import type { UpcastData, UpcastFact } from "telar/spec";

type Rec = Readonly<Record<string, unknown>>;

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const field = (value: unknown, key: string): unknown => (isRec(value) ? value[key] : undefined);

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const SHA40_RE = /^[0-9a-f]{40}$/i;
const PR_NUMBER_RE = /^[1-9]\d*$/;
const GITHUB_PR_URL_RE =
  /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/pull\/([1-9]\d*)$/;
const PR_EVIDENCE_CHECKS = new Set(["result.diff", "result.prod-size"]);
const RESULT_TAGS = new Set(["Built", "AlreadyMet"]);

interface OriginalPrBinding {
  readonly originalPrNumber: string;
  readonly originalPrUrl: string;
  readonly originalPrHead: string;
  readonly originalPrFact: string;
  readonly originalPrRound: string;
  readonly originalPrDiagnostic: string;
}

function emptyBinding(diagnostic = ""): OriginalPrBinding {
  return {
    originalPrNumber: "none",
    originalPrUrl: "none",
    originalPrHead: "none",
    originalPrFact: "none",
    originalPrRound: "none",
    originalPrDiagnostic: diagnostic,
  };
}

function parsePositivePrNumber(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === "string" && PR_NUMBER_RE.test(value)) {
    return value;
  }
  return undefined;
}

interface ExtractedPrRef {
  readonly prNumber: string;
  readonly prUrl: string;
  readonly urlKey: string;
  readonly head: string;
}

type RefExtraction =
  | { readonly ok: true; readonly value: ExtractedPrRef }
  | { readonly ok: false; readonly reason: string };

function extractPrEvidenceFromRefs(refs: unknown, expectedHeadLower: string): RefExtraction {
  if (!Array.isArray(refs)) {
    return { ok: false, reason: "check-observed PR evidence is missing a refs array" };
  }
  const prRefs: Rec[] = [];
  const commitRefs: Rec[] = [];
  for (const item of refs) {
    if (!isRec(item)) continue;
    if (item["kind"] === "pull-request") prRefs.push(item);
    else if (item["kind"] === "commit") commitRefs.push(item);
  }
  if (prRefs.length !== 1 || commitRefs.length !== 1) {
    return {
      ok: false,
      reason:
        "check-observed PR evidence must carry exactly one pull-request ref and one commit ref",
    };
  }
  const [prRef] = prRefs;
  const [commitRef] = commitRefs;
  if (prRef === undefined || commitRef === undefined) {
    return { ok: false, reason: "check-observed PR evidence is incomplete" };
  }
  const prNumber = parsePositivePrNumber(prRef["id"]);
  const prUrl = nonEmptyString(prRef["url"]);
  const commitSha = nonEmptyString(commitRef["id"]);
  if (prNumber === undefined || prUrl === undefined || commitSha === undefined) {
    return {
      ok: false,
      reason:
        "check-observed PR evidence is missing a valid PR number, canonical URL, or commit SHA",
    };
  }
  const urlMatch = GITHUB_PR_URL_RE.exec(prUrl);
  if (urlMatch === null || urlMatch[3] !== prNumber) {
    return {
      ok: false,
      reason:
        "check-observed PR URL is not a canonical GitHub pull request URL matching the PR number",
    };
  }
  if (!SHA40_RE.test(commitSha) || commitSha.toLowerCase() !== expectedHeadLower) {
    return {
      ok: false,
      reason: "check-observed commit ref does not match the recorded full 40-hex reviewed head",
    };
  }
  return {
    ok: true,
    value: {
      prNumber,
      prUrl,
      urlKey: prUrl.toLowerCase(),
      head: expectedHeadLower,
    },
  };
}

function collectRoundPrEvidence(
  facts: readonly UpcastFact[],
  builtIdx: number,
  upperIdx: number,
  repo: string,
  headLower: string,
):
  | { readonly ok: true; readonly chosen: ExtractedPrRef & { readonly factId: string } }
  | { readonly ok: false; readonly reason: string } {
  let chosen: (ExtractedPrRef & { readonly factId: string }) | undefined;
  for (let idx = builtIdx + 1; idx < upperIdx; idx += 1) {
    const fact = facts[idx];
    if (fact === undefined || fact.kind !== "check-observed") continue;
    const checkName = field(fact.payload, "check");
    if (typeof checkName !== "string" || !PR_EVIDENCE_CHECKS.has(checkName)) continue;
    const args = field(fact.payload, "args");
    if (field(args, "repo") !== repo) continue;
    const argHead = nonEmptyString(field(args, "head"));
    if (argHead === undefined || argHead.toLowerCase() !== headLower) continue;
    if (field(fact.payload, "ok") !== true) continue;

    const extracted = extractPrEvidenceFromRefs(
      field(field(fact.payload, "evidence"), "refs"),
      headLower,
    );
    if (!extracted.ok) return { ok: false, reason: extracted.reason };
    if (chosen === undefined) {
      chosen = { ...extracted.value, factId: fact.id };
    } else if (
      chosen.prNumber !== extracted.value.prNumber ||
      chosen.urlKey !== extracted.value.urlKey ||
      chosen.head !== extracted.value.head
    ) {
      return {
        ok: false,
        reason:
          "contradictory PR evidence across result.diff / result.prod-size observations in current round",
      };
    }
  }
  if (chosen === undefined) {
    return {
      ok: false,
      reason:
        "no successful result.diff or result.prod-size PR evidence in current round before Merge",
    };
  }
  return { ok: true, chosen };
}

/**
 * Recovers the unique, fact-derived original PR binding for an upgraded Built round from ordered
 * case facts. Never reads design prose, size references, other rounds, or post-Merge evidence.
 * Missing or contradictory provenance returns empty binding fields with a diagnostic so ordinary
 * cases are never pinned.
 */
export function extractOriginalPrBinding(input: {
  readonly state: string;
  readonly data: UpcastData;
  readonly facts: readonly UpcastFact[];
  readonly resultKind: "built" | "already-met";
}): OriginalPrBinding {
  const { state, data, facts, resultKind } = input;
  const diag = (reason: string) => emptyBinding(state === "merge-requested" ? reason : "");

  if (resultKind !== "built") return emptyBinding();
  const repo = nonEmptyString(data["repo"]);
  const head = nonEmptyString(data["head"]);
  const round = nonEmptyString(data["round"]);
  if (repo === undefined || head === undefined || round === undefined) {
    return diag("missing recorded repo, head, or round on merge-requested Built outcome");
  }
  if (!SHA40_RE.test(head)) {
    return diag("recorded head is not a full 40-hex commit SHA");
  }
  const headLower = head.toLowerCase();

  const builtIdx = facts.findIndex((f) => f.id === round);
  if (builtIdx < 0) return diag("current round fact not found in case trail");
  const builtFact = facts[builtIdx];
  const builtAnswer = field(builtFact?.payload, "payload");
  const builtHead = nonEmptyString(field(builtAnswer, "head"));
  if (
    builtFact === undefined ||
    builtFact.kind !== "answer-recorded" ||
    field(builtFact.payload, "role") !== "builder" ||
    field(builtAnswer, "_tag") !== "Built" ||
    field(builtAnswer, "repo") !== repo ||
    builtHead === undefined ||
    builtHead.toLowerCase() !== headLower
  ) {
    return diag("current round fact does not match a builder Built answer for recorded repo/head");
  }
  const hasLaterResult = facts.some(
    (f, idx) =>
      idx > builtIdx &&
      f.kind === "answer-recorded" &&
      field(f.payload, "role") === "builder" &&
      RESULT_TAGS.has(String(field(field(f.payload, "payload"), "_tag"))),
  );
  if (hasLaterResult) return diag("a later builder result supersedes the current round fact");

  const mergeIdx = facts.findIndex(
    (f, idx) =>
      idx > builtIdx &&
      f.kind === "answer-recorded" &&
      field(f.payload, "role") === "lead" &&
      field(field(f.payload, "payload"), "_tag") === "Merge",
  );
  if (state === "merge-requested" && mergeIdx < 0) {
    return emptyBinding("no recorded lead Merge answer after current Built round");
  }
  const upperIdx = mergeIdx >= 0 ? mergeIdx : facts.length;
  const found = collectRoundPrEvidence(facts, builtIdx, upperIdx, repo, headLower);
  if (!found.ok) return diag(found.reason);
  return {
    originalPrNumber: found.chosen.prNumber,
    originalPrUrl: found.chosen.prUrl,
    originalPrHead: found.chosen.head,
    originalPrFact: found.chosen.factId,
    originalPrRound: round,
    originalPrDiagnostic: "",
  };
}
