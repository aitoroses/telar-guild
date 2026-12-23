import * as Schema from "effect/Schema";
import {
  ObserverError,
  defineObserver,
  type EvidenceRef,
  type Observer,
  type WorldPowers,
} from "telar/spec";
import { githubPullObserver, type GithubPullParams } from "telar/std";
import { GITHUB_TOKEN_SECRET_REF } from "../grants.ts";
import { parseIsoMs } from "../iso-time.ts";
import {
  GITHUB_PAGE_SIZE,
  GithubGateBlockedError,
  GithubPullParamsSchema,
  SHA40_RE,
  createGithubFetcher,
  isRec,
  nonEmpty,
  normalizeEvidenceAt,
  resolveGithubPullTarget,
  type GhFetch,
  type Rec,
} from "./github-http.ts";

export const GITHUB_MERGED_OBSERVER_ID = "guild/observe/github-merged/1" as const;

type GithubMergedParams = GithubPullParams;

const MAX_PULL_PAGES = 10;
const PR_NUMBER_RE = /^[1-9]\d*$/;
const GITHUB_PR_URL_RE =
  /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/pull\/([1-9]\d*)$/;

const RECONCILE_KEYS = [
  "reconcilePrNumber",
  "reconcilePrUrl",
  "reconcilePrHead",
  "reconcilePrFact",
  "reconcileRound",
  "reconcileRequest",
  "reconcileFinalHead",
  "reconcileSquash",
] as const;

type RefusalResult = {
  readonly ok: false;
  readonly evidence: { readonly refs: readonly EvidenceRef[] };
};

function refuse(
  code: string,
  detail: string,
  extraRefs: readonly EvidenceRef[] = [],
): RefusalResult {
  return {
    ok: false,
    evidence: {
      refs: [{ kind: "stack-refusal", id: `${code}: ${detail}` }, ...extraRefs],
    },
  };
}

class StackRefusal extends Error {
  readonly refusal: RefusalResult;
  constructor(code: string, detail: string, extraRefs: readonly EvidenceRef[] = []) {
    super(`${code}: ${detail}`);
    this.name = "StackRefusal";
    this.refusal = refuse(code, detail, extraRefs);
  }
}

function repoFullName(repoObj: unknown): string | undefined {
  if (!isRec(repoObj)) return undefined;
  const full = nonEmpty(repoObj["full_name"]);
  if (full !== undefined) return full;
  const owner = isRec(repoObj["owner"]) ? nonEmpty(repoObj["owner"]["login"]) : undefined;
  const name = nonEmpty(repoObj["name"]);
  return owner !== undefined && name !== undefined ? `${owner}/${name}` : undefined;
}

function parseJsonOrRefuse(body: string, label: string): unknown {
  try {
    return JSON.parse(body);
  } catch (err: unknown) {
    throw new StackRefusal("malformed-response", `invalid GitHub ${label} JSON: ${String(err)}`);
  }
}

function fetchJsonObject(fetchGh: GhFetch, url: string, label: string): Rec {
  const resp = fetchGh(url);
  if (resp.status === 404 || resp.status === 422) {
    throw new StackRefusal("not-found", `GitHub ${label} returned status ${String(resp.status)}`);
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new ObserverError(
      "GITHUB_API_ERROR",
      `GitHub ${label} API error (status ${String(resp.status)}): ${resp.body}`,
    );
  }
  const parsed = parseJsonOrRefuse(resp.body, label);
  if (!isRec(parsed)) {
    throw new StackRefusal("malformed-response", `GitHub ${label} response must be a JSON object`);
  }
  return parsed;
}

function fetchPullPagesStrict(
  fetchGh: GhFetch,
  repoBase: string,
  headSha: string,
): readonly unknown[] {
  const all: unknown[] = [];
  for (let page = 1; page <= MAX_PULL_PAGES; page += 1) {
    const resp = fetchGh(
      `${repoBase}/commits/${headSha}/pulls?per_page=${String(GITHUB_PAGE_SIZE)}&page=${String(page)}`,
    );
    if (resp.status === 404 || resp.status === 422) {
      throw new StackRefusal(
        "commit-not-found",
        `commit ${headSha} pulls returned status ${String(resp.status)}`,
      );
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new ObserverError(
        "GITHUB_API_ERROR",
        `GitHub pulls API error (status ${String(resp.status)}): ${resp.body}`,
      );
    }
    const parsed = parseJsonOrRefuse(resp.body, "pulls");
    if (!Array.isArray(parsed)) {
      throw new StackRefusal("malformed-response", "GitHub pulls response must be a JSON array");
    }
    for (const item of parsed) all.push(item);
    if (parsed.length < GITHUB_PAGE_SIZE) return all;
  }
  throw new StackRefusal(
    "truncated-pulls-pagination",
    `GitHub pulls pagination exceeded ${String(MAX_PULL_PAGES)} pages (${String(all.length)} items)`,
  );
}

interface VerifiedPrDetail {
  readonly number: number;
  readonly url: string;
  readonly state: string;
  readonly mergedAt: string;
  readonly headSha: string;
  readonly baseRef: string;
  readonly baseSha: string;
  readonly mergeCommitSha: string;
  readonly headRepo: string;
  readonly baseRepo: string;
}

function parseCanonicalPrUrl(
  url: string,
  expectedOwner: string,
  expectedName: string,
  expectedNumber: number,
  label: string,
): string {
  const match = GITHUB_PR_URL_RE.exec(url);
  if (match === null) {
    throw new StackRefusal(
      "malformed-pr-url",
      `${label} is not a canonical GitHub pull request URL`,
    );
  }
  const [, owner, name, numStr] = match;
  if (
    owner?.toLowerCase() !== expectedOwner.toLowerCase() ||
    name?.toLowerCase() !== expectedName.toLowerCase() ||
    numStr !== String(expectedNumber)
  ) {
    throw new StackRefusal(
      "pr-url-mismatch",
      `${label} (${url}) does not match ${expectedOwner}/${expectedName}#${String(expectedNumber)}`,
    );
  }
  return url;
}

interface ExpectedPr {
  readonly owner: string;
  readonly name: string;
  readonly base: string;
  readonly prNumber: number;
  readonly finalHead: string;
  readonly squash: string;
}

function verifyPrReposAndRefs(
  raw: Rec,
  expected: ExpectedPr,
): {
  readonly headSha: string;
  readonly baseRef: string;
  readonly baseSha: string;
  readonly mergeCommitSha: string;
  readonly headRepo: string;
  readonly baseRepo: string;
} {
  const expectedSlug = `${expected.owner}/${expected.name}`.toLowerCase();
  const headObj = isRec(raw["head"]) ? raw["head"] : undefined;
  const baseObj = isRec(raw["base"]) ? raw["base"] : undefined;
  if (headObj === undefined || baseObj === undefined) {
    throw new StackRefusal("malformed-pr", "PR detail is missing head or base object");
  }
  const headRepo = repoFullName(headObj["repo"]);
  const baseRepo = repoFullName(baseObj["repo"]);
  if (headRepo === undefined || headRepo.toLowerCase() !== expectedSlug) {
    throw new StackRefusal(
      "wrong-head-repo",
      `PR #${String(expected.prNumber)} head repo ${String(headRepo)} does not match ${expected.owner}/${expected.name}`,
    );
  }
  if (baseRepo === undefined || baseRepo.toLowerCase() !== expectedSlug) {
    throw new StackRefusal(
      "wrong-base-repo",
      `PR #${String(expected.prNumber)} base repo ${String(baseRepo)} does not match ${expected.owner}/${expected.name}`,
    );
  }
  const baseRef = nonEmpty(baseObj["ref"]);
  if (baseRef !== expected.base) {
    throw new StackRefusal(
      "wrong-base-branch",
      `PR #${String(expected.prNumber)} base ref ${String(baseRef)} does not match configured ${expected.base}`,
    );
  }
  const headSha = nonEmpty(headObj["sha"]);
  if (
    headSha === undefined ||
    !SHA40_RE.test(headSha) ||
    headSha.toLowerCase() !== expected.finalHead
  ) {
    throw new StackRefusal(
      "final-head-mismatch",
      `PR #${String(expected.prNumber)} head SHA ${String(headSha)} does not match finalHead ${expected.finalHead}`,
    );
  }
  const baseSha = nonEmpty(baseObj["sha"]);
  if (baseSha === undefined || !SHA40_RE.test(baseSha)) {
    throw new StackRefusal(
      "malformed-base-sha",
      `PR #${String(expected.prNumber)} lacks a full 40-hex base SHA`,
    );
  }
  const mergeCommitSha = nonEmpty(raw["merge_commit_sha"]);
  if (
    mergeCommitSha === undefined ||
    !SHA40_RE.test(mergeCommitSha) ||
    mergeCommitSha.toLowerCase() !== expected.squash
  ) {
    throw new StackRefusal(
      "squash-mismatch",
      `PR #${String(expected.prNumber)} merge_commit_sha ${String(mergeCommitSha)} does not match squash ${expected.squash}`,
    );
  }
  return {
    headSha: headSha.toLowerCase(),
    baseRef,
    baseSha: baseSha.toLowerCase(),
    mergeCommitSha: mergeCommitSha.toLowerCase(),
    headRepo: headRepo.toLowerCase(),
    baseRepo: baseRepo.toLowerCase(),
  };
}

function verifyPrDetail(raw: Rec, expected: ExpectedPr): VerifiedPrDetail {
  const num = raw["number"];
  if (typeof num !== "number" || !Number.isSafeInteger(num) || num !== expected.prNumber) {
    throw new StackRefusal(
      "wrong-pr-number",
      `PR detail number ${String(num)} does not match bound PR #${String(expected.prNumber)}`,
    );
  }
  const url = nonEmpty(raw["html_url"]);
  if (url === undefined) {
    throw new StackRefusal("malformed-pr", "PR detail is missing html_url");
  }
  parseCanonicalPrUrl(url, expected.owner, expected.name, expected.prNumber, "PR html_url");

  const state = nonEmpty(raw["state"]);
  if (state !== "closed") {
    throw new StackRefusal(
      "pr-not-closed",
      `PR #${String(expected.prNumber)} state is ${String(state)}`,
    );
  }
  if (raw["merged"] !== true) {
    throw new StackRefusal("pr-not-merged", `PR #${String(expected.prNumber)} is not merged`);
  }
  const mergedAt = nonEmpty(raw["merged_at"]);
  if (mergedAt === undefined || parseIsoMs(mergedAt) === undefined) {
    throw new StackRefusal(
      "missing-merged-at",
      `PR #${String(expected.prNumber)} lacks a valid merged_at timestamp`,
    );
  }
  return {
    number: num,
    url,
    state,
    mergedAt,
    ...verifyPrReposAndRefs(raw, expected),
  };
}

function verifyAssociatedPullEntry(assoc: Rec, expected: ExpectedPr): VerifiedPrDetail {
  const num = assoc["number"];
  if (typeof num !== "number" || !Number.isSafeInteger(num) || num !== expected.prNumber) {
    throw new StackRefusal(
      "wrong-pr-number",
      `associated PR number ${String(num)} does not match bound PR #${String(expected.prNumber)}`,
    );
  }
  const assocUrl = nonEmpty(assoc["html_url"]);
  if (assocUrl === undefined) {
    throw new StackRefusal("malformed-pulls", "associated PR entry is missing html_url");
  }
  parseCanonicalPrUrl(
    assocUrl,
    expected.owner,
    expected.name,
    expected.prNumber,
    "associated PR html_url",
  );
  const assocState = nonEmpty(assoc["state"]);
  if (assocState !== "closed") {
    throw new StackRefusal(
      "pr-not-closed",
      `associated PR #${String(expected.prNumber)} is ${String(assocState)}`,
    );
  }
  if (assoc["merged"] !== undefined && assoc["merged"] !== true) {
    throw new StackRefusal(
      "pr-not-merged",
      `associated PR #${String(expected.prNumber)} reports merged=${JSON.stringify(assoc["merged"])}`,
    );
  }
  const assocMergedAt = nonEmpty(assoc["merged_at"]);
  if (assocMergedAt === undefined || parseIsoMs(assocMergedAt) === undefined) {
    throw new StackRefusal(
      "pr-not-merged",
      `associated PR #${String(expected.prNumber)} is not merged`,
    );
  }
  return {
    number: num,
    url: assocUrl,
    state: assocState,
    mergedAt: assocMergedAt,
    ...verifyPrReposAndRefs(assoc, expected),
  };
}

function verifyAssociationList(
  rawList: readonly unknown[],
  expected: ExpectedPr,
): VerifiedPrDetail {
  const matchedByNumber: Rec[] = [];
  for (const item of rawList) {
    if (!isRec(item)) {
      throw new StackRefusal("malformed-pulls", "commits/<H>/pulls contains a non-object entry");
    }
    const num = item["number"];
    if (num === expected.prNumber) {
      matchedByNumber.push(item);
      continue;
    }
    const itemBase = isRec(item["base"]) ? nonEmpty(item["base"]["ref"]) : undefined;
    const itemHead = isRec(item["head"]) ? nonEmpty(item["head"]["sha"])?.toLowerCase() : undefined;
    const itemMerge = nonEmpty(item["merge_commit_sha"])?.toLowerCase();
    const itemMergedAt = nonEmpty(item["merged_at"]);
    if (
      (itemMergedAt !== undefined && itemBase === expected.base) ||
      itemHead === expected.finalHead ||
      itemMerge === expected.squash
    ) {
      throw new StackRefusal(
        "ambiguous-pr-association",
        `commits/<H>/pulls also associates conflicting PR #${String(num)} with reviewed head`,
      );
    }
  }
  if (matchedByNumber.length === 0) {
    throw new StackRefusal(
      "bound-pr-not-associated",
      `bound PR #${String(expected.prNumber)} is not associated with reviewed head`,
    );
  }
  if (matchedByNumber.length > 1) {
    throw new StackRefusal(
      "ambiguous-pr-association",
      `bound PR #${String(expected.prNumber)} appears ${String(matchedByNumber.length)} times in commits/<H>/pulls`,
    );
  }
  const [assoc] = matchedByNumber;
  if (assoc === undefined) {
    throw new StackRefusal("bound-pr-not-associated", "missing associated PR entry");
  }
  return verifyAssociatedPullEntry(assoc, expected);
}

interface VerifiedCommit {
  readonly sha: string;
  readonly treeSha: string;
  readonly parents: readonly string[];
}

function fetchCommitStrict(
  fetchGh: GhFetch,
  repoBase: string,
  expectedSha: string,
  label: string,
): VerifiedCommit {
  const doc = fetchJsonObject(
    fetchGh,
    `${repoBase}/commits/${expectedSha}`,
    `${label} commit ${expectedSha}`,
  );
  const returnedSha = nonEmpty(doc["sha"]);
  if (
    returnedSha === undefined ||
    !SHA40_RE.test(returnedSha) ||
    returnedSha.toLowerCase() !== expectedSha
  ) {
    throw new StackRefusal(
      "commit-identity-mismatch",
      `${label} commit returned sha ${String(returnedSha)} instead of ${expectedSha}`,
    );
  }
  const commitObj = isRec(doc["commit"]) ? doc["commit"] : undefined;
  const treeObj =
    commitObj !== undefined && isRec(commitObj["tree"]) ? commitObj["tree"] : undefined;
  const treeSha = treeObj !== undefined ? nonEmpty(treeObj["sha"]) : undefined;
  if (treeSha === undefined || !SHA40_RE.test(treeSha)) {
    throw new StackRefusal(
      "malformed-commit",
      `${label} commit ${expectedSha} lacks a full 40-hex tree SHA`,
    );
  }
  const rawParents = doc["parents"];
  if (!Array.isArray(rawParents)) {
    throw new StackRefusal(
      "malformed-commit",
      `${label} commit ${expectedSha} lacks a parents array`,
    );
  }
  const parents: string[] = [];
  for (const parent of rawParents) {
    const pSha = isRec(parent) ? nonEmpty(parent["sha"]) : undefined;
    if (pSha === undefined || !SHA40_RE.test(pSha)) {
      throw new StackRefusal(
        "malformed-commit",
        `${label} commit ${expectedSha} has a malformed parent SHA`,
      );
    }
    parents.push(pSha.toLowerCase());
  }
  return { sha: returnedSha.toLowerCase(), treeSha: treeSha.toLowerCase(), parents };
}

function verifySquashOnBranch(
  fetchGh: GhFetch,
  repoBase: string,
  base: string,
  squash: string,
): string {
  const branchDoc = fetchJsonObject(
    fetchGh,
    `${repoBase}/branches/${encodeURIComponent(base)}`,
    `branch ${base}`,
  );
  if (nonEmpty(branchDoc["name"]) !== base) {
    throw new StackRefusal(
      "branch-mismatch",
      `branch lookup returned ${String(branchDoc["name"])} instead of ${base}`,
    );
  }
  const branchCommit = isRec(branchDoc["commit"]) ? branchDoc["commit"] : undefined;
  const tip = branchCommit !== undefined ? nonEmpty(branchCommit["sha"]) : undefined;
  if (tip === undefined || !SHA40_RE.test(tip)) {
    throw new StackRefusal("malformed-branch", `branch ${base} lacks a full 40-hex tip commit SHA`);
  }
  const tipLower = tip.toLowerCase();

  const compareDoc = fetchJsonObject(
    fetchGh,
    `${repoBase}/compare/${squash}...${tipLower}`,
    `compare ${squash}...${tipLower}`,
  );
  const status = nonEmpty(compareDoc["status"]);
  if (status !== "identical" && status !== "ahead") {
    throw new StackRefusal(
      "squash-not-on-branch",
      `squash ${squash} is not an ancestor of ${base} tip ${tipLower} (status: ${String(status)})`,
    );
  }
  const mergeBaseObj = isRec(compareDoc["merge_base_commit"])
    ? compareDoc["merge_base_commit"]
    : undefined;
  const mergeBaseSha = mergeBaseObj !== undefined ? nonEmpty(mergeBaseObj["sha"]) : undefined;
  if (
    mergeBaseSha === undefined ||
    !SHA40_RE.test(mergeBaseSha) ||
    mergeBaseSha.toLowerCase() !== squash
  ) {
    throw new StackRefusal(
      "squash-merge-base-mismatch",
      `compare merge_base_commit ${String(mergeBaseSha)} does not equal squash ${squash}`,
    );
  }
  const baseCommitObj = isRec(compareDoc["base_commit"]) ? compareDoc["base_commit"] : undefined;
  if (baseCommitObj !== undefined) {
    const baseCommitSha = nonEmpty(baseCommitObj["sha"]);
    if (
      baseCommitSha === undefined ||
      !SHA40_RE.test(baseCommitSha) ||
      baseCommitSha.toLowerCase() !== squash
    ) {
      throw new StackRefusal(
        "compare-base-mismatch",
        `compare base_commit ${String(baseCommitSha)} does not equal squash ${squash}`,
      );
    }
  }
  const behindBy = compareDoc["behind_by"];
  if (behindBy !== undefined && behindBy !== 0) {
    throw new StackRefusal(
      "squash-not-on-branch",
      `compare reported behind_by=${JSON.stringify(behindBy)}`,
    );
  }
  const aheadBy = compareDoc["ahead_by"];
  if (status === "identical" && (tipLower !== squash || (aheadBy !== undefined && aheadBy !== 0))) {
    throw new StackRefusal(
      "squash-not-on-branch",
      "identical compare status conflicts with branch tip or ahead_by",
    );
  }
  return tipLower;
}

function samePrDetail(a: VerifiedPrDetail, b: VerifiedPrDetail): boolean {
  return (
    a.number === b.number &&
    a.url.toLowerCase() === b.url.toLowerCase() &&
    a.state === b.state &&
    a.mergedAt === b.mergedAt &&
    a.headSha === b.headSha &&
    a.baseRef === b.baseRef &&
    a.baseSha === b.baseSha &&
    a.mergeCommitSha === b.mergeCommitSha &&
    a.headRepo === b.headRepo &&
    a.baseRepo === b.baseRepo
  );
}

function hasAnyReconcileArg(args: Rec): boolean {
  return RECONCILE_KEYS.some((key) => args[key] !== undefined);
}

function wrapGithubAuthPowers(powers: WorldPowers): WorldPowers {
  return {
    ...powers,
    network: (req) =>
      powers.network({
        ...req,
        ...(req.url.startsWith("https://") ? { bearerSecret: GITHUB_TOKEN_SECRET_REF } : {}),
      }),
  };
}

interface ParsedReconcileRequest {
  readonly base: string;
  readonly prNumberStr: string;
  readonly prNumber: number;
  readonly prFact: string;
  readonly H: string;
  readonly F: string;
  readonly S: string;
}

function parseReconcileArgs(
  args: Rec,
  entry: { readonly owner: string; readonly name: string; readonly base?: string },
  head: string,
): ParsedReconcileRequest {
  const base = nonEmpty(entry.base);
  if (base === undefined) {
    throw new StackRefusal(
      "missing-configured-base",
      `repo ${entry.owner}/${entry.name} has no configured base branch`,
    );
  }
  const prNumberStr = nonEmpty(args["reconcilePrNumber"]);
  const prUrl = nonEmpty(args["reconcilePrUrl"]);
  const prHead = nonEmpty(args["reconcilePrHead"]);
  const prFact = nonEmpty(args["reconcilePrFact"]);
  const round = nonEmpty(args["reconcileRound"]);
  const request = nonEmpty(args["reconcileRequest"]);
  const finalHeadRaw = nonEmpty(args["reconcileFinalHead"]);
  const squashRaw = nonEmpty(args["reconcileSquash"]);
  if (
    prNumberStr === undefined ||
    prUrl === undefined ||
    prHead === undefined ||
    prFact === undefined ||
    round === undefined ||
    request === undefined ||
    finalHeadRaw === undefined ||
    squashRaw === undefined
  ) {
    throw new StackRefusal(
      "incomplete-reconcile-args",
      "reconciliation requires bound PR number, URL, head, fact, round, request, finalHead, and squash",
    );
  }
  if (!PR_NUMBER_RE.test(prNumberStr)) {
    throw new StackRefusal("malformed-pr-number", `invalid bound PR number "${prNumberStr}"`);
  }
  const prNumber = Number(prNumberStr);
  parseCanonicalPrUrl(prUrl, entry.owner, entry.name, prNumber, "bound PR URL");
  if (
    !SHA40_RE.test(head) ||
    !SHA40_RE.test(prHead) ||
    !SHA40_RE.test(finalHeadRaw) ||
    !SHA40_RE.test(squashRaw)
  ) {
    throw new StackRefusal(
      "malformed-sha",
      "reviewed head, bound PR head, finalHead, and squash must all be full 40-hex commit SHAs",
    );
  }
  const H = head.toLowerCase();
  const F = finalHeadRaw.toLowerCase();
  const S = squashRaw.toLowerCase();
  if (prHead.toLowerCase() !== H) {
    throw new StackRefusal(
      "bound-head-mismatch",
      `bound PR head ${prHead} does not match outcome head ${H}`,
    );
  }
  if (H === F || H === S || F === S) {
    throw new StackRefusal(
      "non-distinct-commits",
      "reviewed head, finalHead, and squash must be distinct commits",
    );
  }
  return { base, prNumberStr, prNumber, prFact, H, F, S };
}

function verifyStackedGraph(
  fetchGh: GhFetch,
  repoBase: string,
  expected: ExpectedPr,
  req: ParsedReconcileRequest,
) {
  const { H, F, S, base, prNumber, prNumberStr, prFact } = req;
  const assoc1 = verifyAssociationList(fetchPullPagesStrict(fetchGh, repoBase, H), expected);
  const detail1 = verifyPrDetail(
    fetchJsonObject(fetchGh, `${repoBase}/pulls/${String(prNumber)}`, `PR #${String(prNumber)}`),
    expected,
  );
  if (!samePrDetail(assoc1, detail1)) {
    throw new StackRefusal(
      "inconsistent-pr-data",
      "associated PR entry disagrees with PR detail on initial read",
    );
  }
  const P = detail1.baseSha;
  if (new Set([H, F, P, S]).size !== 4) {
    throw new StackRefusal(
      "non-distinct-commits",
      "H, F, P, and S must be four distinct commit SHAs",
    );
  }
  const commitH = fetchCommitStrict(fetchGh, repoBase, H, "reviewed head");
  const commitF = fetchCommitStrict(fetchGh, repoBase, F, "final head");
  const commitS = fetchCommitStrict(fetchGh, repoBase, S, "squash");
  if (commitF.parents.length !== 2 || commitF.parents[0] !== H || commitF.parents[1] !== P) {
    throw new StackRefusal(
      "invalid-final-head-parents",
      `final head ${F} parents [${commitF.parents.join(", ")}] must equal ordered [${H}, ${P}]`,
    );
  }
  if (commitS.parents.length !== 1 || commitS.parents[0] !== P) {
    throw new StackRefusal(
      "invalid-squash-parents",
      `squash ${S} parents [${commitS.parents.join(", ")}] must equal [${P}]`,
    );
  }
  if (commitH.treeSha !== commitF.treeSha || commitF.treeSha !== commitS.treeSha) {
    throw new StackRefusal(
      "tree-mismatch",
      `trees differ across H (${commitH.treeSha}), F (${commitF.treeSha}), and S (${commitS.treeSha})`,
    );
  }
  const branchTip = verifySquashOnBranch(fetchGh, repoBase, base, S);
  const assoc2 = verifyAssociationList(fetchPullPagesStrict(fetchGh, repoBase, H), expected);
  const detail2 = verifyPrDetail(
    fetchJsonObject(
      fetchGh,
      `${repoBase}/pulls/${String(prNumber)}`,
      `PR #${String(prNumber)} recheck`,
    ),
    expected,
  );
  if (!samePrDetail(assoc2, detail2)) {
    throw new StackRefusal(
      "inconsistent-pr-data",
      "associated PR entry disagrees with PR detail on recheck",
    );
  }
  if (!samePrDetail(detail1, detail2) || !samePrDetail(assoc1, assoc2)) {
    throw new StackRefusal(
      "pr-mutated-during-verification",
      `PR #${String(prNumber)} changed during verification`,
    );
  }
  const evidenceAt = normalizeEvidenceAt(detail1.mergedAt);
  const refs: EvidenceRef[] = [
    { kind: "original-pr-fact", id: prFact },
    { kind: "pull-request", id: prNumberStr, url: detail1.url },
    { kind: "reviewed-head", id: H },
    { kind: "final-head", id: F },
    { kind: "base-commit", id: P },
    { kind: "commit", id: S },
    { kind: "tree", id: commitH.treeSha },
    { kind: "branch-tip", id: `${base}@${branchTip}` },
  ];
  return {
    ok: true as const,
    evidence: { ...(evidenceAt !== undefined ? { at: evidenceAt } : {}), refs },
  };
}

/**
 * Observes `github.merged`. Without reconciliation arguments, delegates to `telar.std`'s
 * `githubPullObserver` with explicit `github:token` on GitHub HTTPS (omitted on loopback HTTP).
 * With reconciliation arguments, verifies the exact stacked-merge commit graph against the
 * configured repository, base branch, bound original PR, ordered parents, identical trees, and
 * branch ancestry.
 */
export const githubMergedObserver: Observer<typeof GITHUB_MERGED_OBSERVER_ID, GithubMergedParams> =
  defineObserver({
    id: GITHUB_MERGED_OBSERVER_ID,
    params: Schema.toStandardSchemaV1(GithubPullParamsSchema),
    observe: ({ check, args, params: p }, powers) => {
      if (!hasAnyReconcileArg(args)) {
        return githubPullObserver.observe({ check, args, params: p }, wrapGithubAuthPowers(powers));
      }
      try {
        const { entry, head, scheme, repoBase } = resolveGithubPullTarget(p, args);
        const req = parseReconcileArgs(args, entry, head);
        const fetchGh = createGithubFetcher(powers, scheme);
        const expected: ExpectedPr = {
          owner: entry.owner,
          name: entry.name,
          base: req.base,
          prNumber: req.prNumber,
          finalHead: req.F,
          squash: req.S,
        };
        return verifyStackedGraph(fetchGh, repoBase, expected, req);
      } catch (err: unknown) {
        if (err instanceof StackRefusal) return err.refusal;
        if (err instanceof GithubGateBlockedError) {
          throw new ObserverError(err.code, err.message);
        }
        throw err;
      }
    },
  });
