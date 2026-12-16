import { GO } from "./delivery-decisions.ts";
import type { ScenarioBuilder } from "telar/scenario";
import type { TelarSpecV1 } from "telar/spec";
import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { READY_BREAK, SMALL_DESIGN, bindChild } from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";

// Deterministic incident identities reproducing c-000931 on a sanitized repository (acme/core).
export const INCIDENT_PR_NUMBER = 723;
export const INCIDENT_PR_URL = "https://github.com/acme/core/pull/723";
export const REVIEWED_HEAD = "c52bc0f960c64f6eed219aff5671c4c16232eae7";
export const FINAL_HEAD = "857dfb7875d9952cb395ec0e697308f47c06151f";
export const BASE_PREDECESSOR = "452c39296eb3a63dedc3e9a7c99eaa5e2d0d8bc6";
export const SQUASH_SHA = "91effc850a8d99cf81308c93a4c5c997d2fe1504";
export const SHARED_TREE = "bbf94ad97949d3c5dd34007d8577a22a96f91066";
export const CHANGED_TREE = "1111111111111111111111111111111111111111";
export const BRANCH_TIP = "2222222222222222222222222222222222222222";
const MERGED_AT = "2026-12-14T16:30:00Z";
const RELEASE_TAG = "v6.49.0";
const RELEASE_PUBLISHED_AT = "2026-12-14T17:10:00Z";
export const PROJECT = "core-proj";
export const REPO = "core";
const PRE_MERGE_SCHEME = "http" as const;
export const PRE_MERGE_AUTHORITY = "127.0.0.1:18080";
export const POST_MERGE_AUTHORITY = "api.github.com";

export type NetStub = {
  readonly scheme: "http" | "https";
  readonly authority: string;
  readonly method: "GET";
  readonly path: string;
  readonly status: number;
  readonly body: unknown;
};

export const ghStub = (
  path: string,
  body: unknown,
  status = 200,
  authority: string = POST_MERGE_AUTHORITY,
  scheme: "http" | "https" = authority === PRE_MERGE_AUTHORITY ? PRE_MERGE_SCHEME : "https",
): NetStub => ({
  scheme,
  authority,
  method: "GET",
  path,
  status,
  body,
});

export function stackedMergeConfig(
  repoNames: readonly [string, ...string[]] = [REPO],
): AdmittedGuildConfig {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("base config missing repo");
  const makeRepo = (name: string) => ({
    ...baseRepo,
    id: repoId(name),
    remote: `git@github.com:acme/${name}.git`,
    defaultBranch: "main",
    ci: { _tag: "Checks" as const, requiredChecks: ["build", "test"] as const },
    productionCheck: {
      _tag: "NotProductionReady" as const,
      reason: "stacked merge scenario",
    },
  });
  const [firstRepo, ...restRepos] = repoNames;
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("core")] } : a,
    ),
    areas: [{ id: areaId("core") }],
    projects: [
      {
        id: projectId(PROJECT),
        area: areaId("core"),
        kinds: [kindId("service")],
        repos: [makeRepo(firstRepo), ...restRepos.map(makeRepo)],
        doneWhen: "Stacked merge verified through main CI and release",
        productionReady: false,
      },
    ],
  });
}

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const rec = (value: unknown): Rec => {
  if (!isRec(value)) throw new Error("expected object in compiled spec");
  return value;
};
const isSpec = (value: unknown): value is TelarSpecV1 =>
  isRec(value) && isRec(value["protocols"]) && isRec(value["schemas"]);
const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
const unknownList = (value: unknown): unknown[] =>
  Array.isArray(value) ? Array.from<unknown>(value) : [];

const list = (value: unknown): Rec[] => {
  if (!Array.isArray(value) || !value.every(isRec)) throw new Error("expected array in spec");
  return value;
};

const STACK_FIELDS = new Set([
  "originalPrNumber",
  "originalPrUrl",
  "originalPrHead",
  "originalPrFact",
  "originalPrRound",
  "originalPrDiagnostic",
  "stackRequest",
  "stackFinalHead",
  "stackSquash",
  "extraStackReconcileUsed",
  "mainTarget",
  "mainAt",
  "mergeMode",
]);

const STACK_STATES = new Set(["stack-verifying", "stack-ci-failed", "stack-cancelling"]);
const STACK_STEPS = new Set([
  "reconcile-stack",
  "grant-extra-stack-reconcile",
  "stack-verified",
  "stack-verified-after-grant",
  "stack-rejected",
  "stack-rejected-after-grant",
  "stack-ci-failed",
  "cancel-reconcile-stack",
  "stack-cancelled",
  "stack-cancelled-after-grant",
  "escalate-stack-verifying",
  "retry-stack-ci",
  "cancel-stack-ci-failed",
  "stack-ci-loop-escalation",
  "stop-stack-ci-failed",
  "escalate-stack-ci-failed",
  "extra-ci-retry-stack",
  "released-stacked",
  "release-check-failed-stacked",
]);

/**
 * Compiled pre-upgrade spec (before stacked-merge fields, states, and Guild github.merged observer).
 * Points pre-merge observers at `PRE_MERGE_AUTHORITY` so offline scenarios can model pre-merge
 * open-PR `result.diff` and post-merge stacked-PR `github.merged` cleanly with zero seeded verdicts.
 */
const legacySpecCache = new WeakMap<AdmittedGuildConfig, TelarSpecV1>();

export function legacyPreStackSpec(cfg: AdmittedGuildConfig): TelarSpecV1 {
  const cached = legacySpecCache.get(cfg);
  if (cached !== undefined) return cached;
  const copy: unknown = JSON.parse(JSON.stringify(guildInstallation(cfg)));
  if (!isSpec(copy)) throw new Error("expected compiled spec");
  const specRec = rec(copy);
  const protocols = rec(specRec["protocols"]);
  const outcome = rec(protocols["outcome"]);
  const schemas = rec(specRec["schemas"]);
  const checks = rec(specRec["checks"]);
  const roster = rec(specRec["roster"]);
  const grants = rec(roster["grants"]);

  // Restore pre-upgrade std github-pull observer and repo-head-check input.
  const mergedCheck = rec(checks["github.merged"]);
  mergedCheck["input"] = "repo-head-check";
  const mergedObs = rec(mergedCheck["observe"]);
  mergedObs["observer"] = "telar.std/observe/github-pull/1";

  // Route pre-merge observations to loopback HTTP PRE_MERGE_AUTHORITY (secrets stay on api.github.com only).
  for (const checkName of [
    "ci.green",
    "github.merged",
    "result.diff",
    "result.prod-size",
    "release.published",
  ]) {
    const chk = checks[checkName];
    if (!isRec(chk) || !isRec(chk["observe"]) || !isRec(chk["observe"]["params"])) continue;
    chk["observe"]["params"]["apiScheme"] = PRE_MERGE_SCHEME;
    chk["observe"]["params"]["apiAuthority"] = PRE_MERGE_AUTHORITY;
  }
  for (const grantee of ["guild", "telar.std"]) {
    const g = grants[grantee];
    if (!isRec(g) || !Array.isArray(g["network"])) continue;
    g["network"].push({
      scheme: PRE_MERGE_SCHEME,
      authority: PRE_MERGE_AUTHORITY,
      methods: ["GET"],
      pathPrefixes: ["/repos/"],
    });
  }

  outcome["states"] = stringList(outcome["states"]).filter((s) => !STACK_STATES.has(s));
  const rawSteps = list(outcome["steps"])
    .filter((s) => !STACK_STEPS.has(String(s["name"])) && !STACK_STATES.has(String(s["from"])))
    .map((s) => {
      const name = String(s["name"]);
      const then = list(s["then"] ?? []).filter(
        (eff) => !STACK_FIELDS.has(String(eff["targetField"])),
      );
      if (
        name === "main-green" ||
        name === "main-green-no-code" ||
        name === "main-green-code-observed" ||
        name === "main-failed"
      ) {
        const patchMainCi = (need: unknown): unknown => {
          if (!isRec(need)) return need;
          if (need["kind"] === "check" && need["check"] === "ci.green") {
            const args = rec(need["args"]);
            return {
              ...need,
              args: { ...args, head: { $field: "head" }, at: { $literal: "merge-commit" } },
            };
          }
          if (need["kind"] === "any" && Array.isArray(need["of"])) {
            return { ...need, of: need["of"].map(patchMainCi) };
          }
          return need;
        };
        const needs = unknownList(s["needs"])
          .filter(
            (n) =>
              !(
                isRec(n) &&
                n["check"] === "guild.compare-string" &&
                isRec(n["args"]) &&
                isRec(n["args"]["left"]) &&
                n["args"]["left"]["$field"] === "mergeMode"
              ),
          )
          .map(patchMainCi);
        if (name === "main-green") {
          return {
            ...s,
            needs: needs.map((n): unknown => {
              if (isRec(n) && n["kind"] === "any" && Array.isArray(n["of"])) {
                const first: unknown = n["of"][0];
                return first;
              }
              return n;
            }),
            then,
          };
        }
        return { ...s, needs, then };
      }
      if (name === "released" || name === "release-check-failed") {
        const needs = unknownList(s["needs"]).filter(
          (n) =>
            !(
              isRec(n) &&
              n["check"] === "guild.compare-string" &&
              isRec(n["args"]) &&
              isRec(n["args"]["left"]) &&
              n["args"]["left"]["$field"] === "mergeMode"
            ),
        );
        return { ...s, needs, then };
      }
      if (name === "merge-requested-loop-escalation") {
        const needs = unknownList(s["needs"]).map((n): unknown => {
          if (isRec(n) && n["kind"] === "any" && Array.isArray(n["of"])) {
            const first: unknown = n["of"][0];
            return first;
          }
          return n;
        });
        return { ...s, needs, then };
      }
      if (name === "grant-extra-ci-retry") {
        const needs = unknownList(s["needs"]).map((n) => {
          if (isRec(n) && n["kind"] === "any" && Array.isArray(n["of"])) {
            return {
              ...n,
              of: n["of"].filter(
                (sub) =>
                  !(
                    isRec(sub) &&
                    isRec(sub["args"]) &&
                    isRec(sub["args"]["right"]) &&
                    sub["args"]["right"]["$literal"] === "stack-ci-failed"
                  ),
              ),
            };
          }
          return n;
        });
        return { ...s, needs, then };
      }
      return { ...s, then };
    });
  outcome["steps"] = rawSteps;

  const outcomeDataFields = rec(rec(schemas["outcome-data"])["fields"]);
  const managed = rec(outcome["engineManagedFields"]);
  for (const field of STACK_FIELDS) {
    delete outcomeDataFields[field];
    delete managed[field];
  }
  const leadSchema = rec(schemas["outcome-lead-answer"]);
  const leadVariants = rec(leadSchema["variants"]);
  delete leadVariants["ReconcileStack"];
  delete leadVariants["CancelReconcileStack"];
  const escSchema = rec(schemas["outcome-escalation-resolution"]);
  const escVariants = rec(escSchema["variants"]);
  delete escVariants["GrantExtraStackReconcile"];

  legacySpecCache.set(cfg, copy);
  return copy;
}

export function checksStubs(
  sha: string,
  conclusion: "success" | "failure" | "pending",
  completedAt = "2026-12-14T16:40:00Z",
  authority: string = POST_MERGE_AUTHORITY,
  repoName: string = REPO,
): readonly NetStub[] {
  const runs =
    conclusion === "pending"
      ? [
          { name: "build", status: "in_progress", conclusion: null },
          { name: "test", status: "queued", conclusion: null },
        ]
      : [
          { name: "build", status: "completed", conclusion, completed_at: completedAt },
          { name: "test", status: "completed", conclusion, completed_at: completedAt },
        ];
  return [
    ghStub(
      `/repos/acme/${repoName}/commits/${sha}/check-runs?per_page=100&page=1`,
      { total_count: runs.length, check_runs: runs },
      200,
      authority,
    ),
    ghStub(
      `/repos/acme/${repoName}/commits/${sha}/check-runs`,
      { total_count: runs.length, check_runs: runs },
      200,
      authority,
    ),
    ghStub(
      `/repos/acme/${repoName}/commits/${sha}/status?per_page=100&page=1`,
      { statuses: [] },
      200,
      authority,
    ),
    ghStub(`/repos/acme/${repoName}/commits/${sha}/status`, { statuses: [] }, 200, authority),
    ghStub(
      `/repos/acme/${repoName}/actions/runs?head_sha=${sha}&per_page=100&page=1`,
      { total_count: 0, workflow_runs: [] },
      200,
      authority,
    ),
    ghStub(
      `/repos/acme/${repoName}/actions/runs?head_sha=${sha}`,
      { total_count: 0, workflow_runs: [] },
      200,
      authority,
    ),
  ];
}

export function preMergePrStubs(
  head: string = REVIEWED_HEAD,
  prNumber: number = INCIDENT_PR_NUMBER,
  authority: string = PRE_MERGE_AUTHORITY,
  repoName: string = REPO,
): readonly NetStub[] {
  const pull = {
    number: prNumber,
    state: "open",
    merged: false,
    head: { sha: head, repo: { full_name: `acme/${repoName}` } },
    base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: `acme/${repoName}` } },
    html_url: `https://github.com/acme/${repoName}/pull/${String(prNumber)}`,
    merged_at: null,
    merge_commit_sha: null,
  };
  return [
    ghStub(
      `/repos/acme/${repoName}/commits/${head}/pulls?per_page=100&page=1`,
      [pull],
      200,
      authority,
    ),
    ghStub(`/repos/acme/${repoName}/commits/${head}/pulls`, [pull], 200, authority),
    ghStub(
      `/repos/acme/${repoName}/pulls/${String(prNumber)}/files?per_page=100&page=1`,
      [{ filename: "src/reconcile.ts", additions: 120, deletions: 20, changes: 140 }],
      200,
      authority,
    ),
    ghStub(
      `/repos/acme/${repoName}/contents/.gitattributes?ref=${head}`,
      { message: "Not Found" },
      404,
      authority,
    ),
    ...checksStubs(head, "success", "2026-12-14T16:15:00Z", authority, repoName),
  ];
}

export function mergedStackedPrObject(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    number: INCIDENT_PR_NUMBER,
    html_url: INCIDENT_PR_URL,
    state: "closed",
    merged: true,
    merged_at: MERGED_AT,
    merge_commit_sha: SQUASH_SHA,
    head: { sha: FINAL_HEAD, repo: { full_name: "acme/core" } },
    base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
    ...overrides,
  };
}

export function validStackedGraphStubs(
  overrides: {
    readonly repoName?: string;
    readonly head?: string;
    readonly prNumber?: number;
    readonly finalHead?: string;
    readonly squash?: string;
    readonly pulls?: readonly unknown[];
    readonly prDetail?: Record<string, unknown>;
    readonly commitH?: Record<string, unknown>;
    readonly commitF?: Record<string, unknown>;
    readonly commitS?: Record<string, unknown>;
    readonly branch?: Record<string, unknown>;
    readonly compare?: Record<string, unknown>;
  } = {},
): readonly NetStub[] {
  const repoName = overrides.repoName ?? REPO;
  const head = overrides.head ?? REVIEWED_HEAD;
  const prNumber = overrides.prNumber ?? INCIDENT_PR_NUMBER;
  const finalHead = overrides.finalHead ?? FINAL_HEAD;
  const squash = overrides.squash ?? SQUASH_SHA;
  const pr =
    overrides.prDetail ??
    mergedStackedPrObject({
      number: prNumber,
      html_url: `https://github.com/acme/${repoName}/pull/${String(prNumber)}`,
      merge_commit_sha: squash,
      head: { sha: finalHead, repo: { full_name: `acme/${repoName}` } },
      base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: `acme/${repoName}` } },
    });
  const { merged: _omittedOnList, ...listPr } = pr;
  const pulls = overrides.pulls ?? [listPr];
  return [
    ghStub(`/repos/acme/${repoName}/commits/${head}/pulls?per_page=100&page=1`, pulls),
    ghStub(`/repos/acme/${repoName}/commits/${head}/pulls`, pulls),
    ghStub(`/repos/acme/${repoName}/commits/${finalHead}/pulls?per_page=100&page=1`, pulls),
    ghStub(`/repos/acme/${repoName}/commits/${finalHead}/pulls`, pulls),
    ghStub(`/repos/acme/${repoName}/pulls/${String(prNumber)}`, pr),
    ghStub(
      `/repos/acme/${repoName}/commits/${head}`,
      overrides.commitH ?? {
        sha: head,
        commit: { tree: { sha: SHARED_TREE } },
        parents: [{ sha: BASE_PREDECESSOR }],
      },
    ),
    ghStub(
      `/repos/acme/${repoName}/commits/${finalHead}`,
      overrides.commitF ?? {
        sha: finalHead,
        commit: { tree: { sha: SHARED_TREE } },
        parents: [{ sha: head }, { sha: BASE_PREDECESSOR }],
      },
    ),
    ghStub(
      `/repos/acme/${repoName}/commits/${squash}`,
      overrides.commitS ?? {
        sha: squash,
        commit: { tree: { sha: SHARED_TREE } },
        parents: [{ sha: BASE_PREDECESSOR }],
      },
    ),
    ghStub(
      `/repos/acme/${repoName}/branches/main`,
      overrides.branch ?? { name: "main", commit: { sha: BRANCH_TIP } },
    ),
    ghStub(
      `/repos/acme/${repoName}/compare/${squash}...${BRANCH_TIP}`,
      overrides.compare ?? {
        status: "ahead",
        ahead_by: 1,
        behind_by: 0,
        base_commit: { sha: squash },
        merge_base_commit: { sha: squash },
      },
    ),
  ];
}

const FULL_RELEASE_ASSETS: readonly Readonly<Record<string, unknown>>[] = [
  {
    name: "core-linux-x86_64.tar.gz",
    state: "uploaded",
    size: 4_194_304,
    digest: "sha256:1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff",
    browser_download_url: `https://github.com/acme/core/releases/download/${RELEASE_TAG}/core-linux-x86_64.tar.gz`,
  },
  {
    name: "core-darwin-arm64.tar.gz",
    state: "uploaded",
    size: 4_120_000,
    digest: "sha256:222233334444555566667777888899990000aaaabbbbccccddddeeeeffff1111",
    browser_download_url: `https://github.com/acme/core/releases/download/${RELEASE_TAG}/core-darwin-arm64.tar.gz`,
  },
  {
    name: "core-sdk-6.49.0.tgz",
    state: "uploaded",
    size: 512_000,
    digest: "sha256:33334444555566667777888899990000aaaabbbbccccddddeeeeffff11112222",
    browser_download_url: `https://github.com/acme/core/releases/download/${RELEASE_TAG}/core-sdk-6.49.0.tgz`,
  },
  {
    name: "checksums.txt",
    state: "uploaded",
    size: 512,
    browser_download_url: `https://github.com/acme/core/releases/download/${RELEASE_TAG}/checksums.txt`,
  },
];

export function releaseStubs(
  options: {
    readonly repoName?: string;
    readonly squash?: string;
    readonly tag?: string;
    readonly status?: "identical" | "ahead" | "behind" | "diverged";
    readonly mergeBaseSha?: string;
    readonly assets?: readonly unknown[];
    readonly latestStatus?: number;
    readonly latestBody?: unknown;
  } = {},
): readonly NetStub[] {
  const repoName = options.repoName ?? REPO;
  const squash = options.squash ?? SQUASH_SHA;
  const tag = options.tag ?? RELEASE_TAG;
  const latest =
    options.latestStatus !== undefined
      ? ghStub(
          `/repos/acme/${repoName}/releases/latest`,
          options.latestBody ?? { message: "Not Found" },
          options.latestStatus,
        )
      : ghStub(`/repos/acme/${repoName}/releases/latest`, {
          tag_name: tag,
          draft: false,
          prerelease: false,
          published_at: RELEASE_PUBLISHED_AT,
          html_url: `https://github.com/acme/${repoName}/releases/tag/${tag}`,
          assets: options.assets ?? FULL_RELEASE_ASSETS,
        });
  return [
    latest,
    ghStub(`/repos/acme/${repoName}/compare/${squash}...${tag}`, {
      status: options.status ?? "ahead",
      ahead_by: options.status === "identical" ? 0 : 1,
      behind_by: options.status === "behind" || options.status === "diverged" ? 2 : 0,
      base_commit: { sha: squash },
      merge_base_commit: { sha: options.mergeBaseSha ?? squash },
    }),
  ];
}

export function RECONCILE_PAYLOAD(
  finalHead: string = FINAL_HEAD,
  squash: string = SQUASH_SHA,
): {
  readonly _tag: "ReconcileStack";
  readonly finalHead: string;
  readonly squash: string;
  readonly decisions: readonly [
    {
      readonly decision: string;
      readonly why: string;
      readonly evidence: readonly [
        { readonly kind: string; readonly id: string; readonly title: string },
      ];
    },
  ];
} {
  return {
    _tag: "ReconcileStack" as const,
    finalHead,
    squash,
    decisions: [
      {
        decision: "Reconcile verified no-content stacked merge on bound PR 723",
        why: "PR 723 refreshed main with identical tree before squash merge",
        evidence: [{ kind: "pull-request", id: "723", title: "Merged stacked integration PR" }],
      },
    ],
  };
}

/**
 * Drives a legacy pre-upgrade Built outcome to `merge-requested` with real observed `result.diff`
 * PR #723 evidence on `PRE_MERGE_AUTHORITY`, combining `postMergeNetwork` on `POST_MERGE_AUTHORITY`
 * into one scenario-wide offline network table.
 */
const BUILT_PR723_PAYLOAD = {
  _tag: "Built" as const,
  repo: REPO,
  head: REVIEWED_HEAD,
  prodChangedLines: 140,
  totalChangedLines: 140,
  removedLines: 20,
  realStartCheck: { command: "just check", result: "passed" },
  decisions: [],
};

const mergeConflictReopen = (n: number) => ({
  _tag: "Reopen" as const,
  recheck: "reviewer" as const,
  findings: [
    {
      title: `Merge conflict round ${String(n)}`,
      kind: "contract-violation",
      basis: "The reviewed commit must merge",
      impact: "A conflict prevents merging",
      detail: "Rebase before merge",
      evidence: [],
    },
  ],
  decisions: [],
});

export function driveLegacyReopenExhaustedToMergeRequested(input: {
  readonly id: string;
  readonly title: string;
  readonly cfg: AdmittedGuildConfig;
  readonly postMergeNetwork: readonly NetStub[];
}): ScenarioBuilder<
  { readonly $o1: "outcome"; readonly $r1: "reading"; readonly $r2: "reading" },
  {
    readonly $cos: "chief-of-staff";
    readonly $lead: "lead";
    readonly $architect: "architect";
    readonly $builder: "builder";
    readonly $rev1: "reviewer";
    readonly $rev2: "reviewer";
  }
> {
  const legacy = legacyPreStackSpec(input.cfg);
  return storyScenario({
    id: scenarioId(input.id),
    title: input.title,
    stories: [storyId("story-17"), storyId("story-18")],
    origin: { kind: "plugin-config", config: input.cfg, spec: legacy },
  })
    .world({
      clockStart: "2026-12-14T16:00:00Z",
      network: [...preMergePrStubs(), ...input.postMergeNetwork],
    })
    .open("$o1", {
      protocol: "outcome",
      scope: PROJECT,
      data: {
        project: PROJECT,
        title: input.title,
        doneWhen: "Verified through main CI and published release",
        subtraction: "Keep one outcome across stacked merge recovery",
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer({ case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o1", seat: "$lead", payload: GO })
    .answer(
      { case: "$o1", seat: "$builder", payload: BUILT_PR723_PAYLOAD },
      { bind: { $r1: bindChild("reading", "reviewer") } },
    )
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r1" })
    .answer({ case: "$r1", seat: "$rev1", payload: READY_BREAK })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer({ case: "$o1", seat: "$lead", payload: mergeConflictReopen(1) })
    .answer(
      { case: "$o1", seat: "$builder", payload: BUILT_PR723_PAYLOAD },
      { bind: { $r2: bindChild("reading", "reviewer") } },
    )
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer({
      case: "$r2",
      seat: "$rev2",
      payload: {
        ...READY_BREAK,
        priorResolutions: [{ title: "Merge conflict round 1", status: "fixed", note: "Rebased" }],
      },
    })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    );
}

export function driveLegacyToMergeRequested(input: {
  readonly id: string;
  readonly title: string;
  readonly cfg: AdmittedGuildConfig;
  readonly postMergeNetwork: readonly NetStub[];
  readonly extraPreMergeNetwork?: readonly NetStub[];
  readonly prodChangedLines?: number;
}): ScenarioBuilder<
  { readonly $o1: "outcome"; readonly $r1: "reading" },
  {
    readonly $cos: "chief-of-staff";
    readonly $lead: "lead";
    readonly $architect: "architect";
    readonly $builder: "builder";
    readonly $rev1: "reviewer";
  }
> {
  const legacy = legacyPreStackSpec(input.cfg);
  return storyScenario({
    id: scenarioId(input.id),
    title: input.title,
    stories: [storyId("story-17"), storyId("story-18")],
    origin: { kind: "plugin-config", config: input.cfg, spec: legacy },
  })
    .world({
      clockStart: "2026-12-14T16:00:00Z",
      network: [
        ...preMergePrStubs(),
        ...(input.extraPreMergeNetwork ?? []),
        ...input.postMergeNetwork,
      ],
    })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: input.title,
          doneWhen: "Verified through main CI and published release",
          subtraction: "Remove manual reconciliation workaround",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer({ case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o1", seat: "$lead", payload: GO })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Built",
          repo: REPO,
          head: REVIEWED_HEAD,
          prodChangedLines: input.prodChangedLines ?? 140,
          totalChangedLines: input.prodChangedLines ?? 140,
          removedLines: 20,
          realStartCheck: { command: "just check", result: "passed" },
          decisions: [],
        },
      },
      {
        bind: { $r1: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r1" })
    .answer({ case: "$r1", seat: "$rev1", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    );
}
