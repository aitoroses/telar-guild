import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { buildResult, driveToBuilding, driveToMerging, outcomeConfig } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "the size-gate observer uses the host's authenticated GitHub access, and
// unauthenticated GitHub observers fail admission", written from its doneWhen and invariants alone.
// A GitHub that refuses the size gate or the release gate with an auth error (401) or a rate limit
// (429, or 403 saying so) is an observation that failed, never an endless wait: the outcome moves
// result-sizing -> size-refused or release-waiting -> release-blocked, the lead wakes with RetrySize
// or RetryRelease and Stop, a retry re-enters the gate and observes again without passing it, and a
// refusal never opens a reading nor releases the outcome.

const step = (from: string, to: string) => ({ kind: "step-taken", case: "$o1", from, to }) as const;
const observed = (check: string, ok: boolean) => ({ kind: "check-observed", check, ok }) as const;

const RETRY_SIZE = { _tag: "RetrySize", decisions: [] } as const;
const RETRY_RELEASE = { _tag: "RetryRelease", decisions: [] } as const;
const STOP = { _tag: "Stop", question: "GitHub keeps refusing the gate" } as const;
const MERGE = { _tag: "Merge", decisions: [] } as const;

const RATE = { message: "API rate limit exceeded for user ID 1." };
const BAD_CREDENTIALS = { message: "Bad credentials" };
const GH = { scheme: "https", authority: "api.github.com", method: "GET" } as const;
const stub = (path: string, body: unknown, status: number) => ({ ...GH, path, status, body });
type Stub = ReturnType<typeof stub>;
type Refusal = readonly [status: number, body: unknown];
const RATE_LIMITED: Refusal = [403, RATE];
const TOO_MANY: Refusal = [429, RATE];
const UNAUTHORIZED: Refusal = [401, BAD_CREDENTIALS];

// ---- size gate --------------------------------------------------------------------------------

const SIZE_CFG = outcomeConfig([{ id: "alpha" }]);
const SIZE_REPO = "alpha-svc";
const SIZE_SLUG = "team/alpha-svc";
const NO_READING = {
  scope: "all",
  counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 0 }],
} as const;

/** Every pull-request call of the size gate answers with the same refusal. */
const refusedPulls = (head: string, [status, body]: Refusal): readonly Stub[] => [
  stub(`/repos/${SIZE_SLUG}/commits/${head}/pulls?per_page=100&page=1`, body, status),
  stub(`/repos/${SIZE_SLUG}/commits/${head}/pulls`, body, status),
];

function sizeRefusedBy(id: string, title: string, head: string, refusal: Refusal) {
  return driveToBuilding({
    id,
    title,
    stories: ["story-16"],
    config: SIZE_CFG,
    project: "alpha",
  })
    .world({ network: refusedPulls(head, refusal) })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(SIZE_REPO, head, 180, 360) },
      {
        expect: {
          states: { $o1: "size-refused" },
          trail: {
            ...NO_READING,
            contains: [step("result-sizing", "size-refused"), observed("result.prod-size", false)],
            absent: [step("result-sizing", "result-sized")],
          },
        },
      },
    );
}

// ---- release gate -----------------------------------------------------------------------------

const REL_HEAD = "abc1234";
const MERGE_SHA = "9".repeat(40);
const MERGED_AT = "2026-12-01T10:00:00Z";
const REL_REPO = "api";

function relConfig(): AdmittedGuildConfig {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("base config missing repo");
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("core")] } : a,
    ),
    areas: [{ id: areaId("core") }],
    projects: [
      {
        id: projectId("api-proj"),
        area: areaId("core"),
        kinds: [kindId("service")],
        repos: [
          {
            ...baseRepo,
            id: repoId(REL_REPO),
            remote: "git@github.com:acme/api.git",
            ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
            productionCheck: { _tag: "NotProductionReady", reason: "release gate proof" },
          },
        ],
        doneWhen: "api ships in a published release",
        productionReady: false,
      },
    ],
  });
}

const greenChecks = (sha: string): readonly Stub[] => [
  stub(
    `/repos/acme/api/commits/${sha}/check-runs`,
    {
      check_runs: [
        { name: "build", status: "completed", conclusion: "success" },
        { name: "test", status: "completed", conclusion: "success" },
      ],
    },
    200,
  ),
  stub(`/repos/acme/api/commits/${sha}/status`, { statuses: [] }, 200),
];
const mergedPull = {
  number: 1,
  state: "closed",
  head: { sha: REL_HEAD },
  base: { ref: "main" },
  html_url: "https://github.com/acme/api/pull/1",
  merged_at: MERGED_AT,
  merge_commit_sha: MERGE_SHA,
};
const mergedPulls = (): readonly Stub[] => [
  stub(`/repos/acme/api/commits/${REL_HEAD}/pulls?per_page=100&page=1`, [mergedPull], 200),
  stub(`/repos/acme/api/commits/${REL_HEAD}/pulls`, [mergedPull], 200),
  stub(
    `/repos/acme/api/pulls/1/files?per_page=100&page=1`,
    [{ filename: "src/app.ts", additions: 120, deletions: 60, changes: 180 }],
    200,
  ),
  stub(`/repos/acme/api/contents/.gitattributes?ref=${REL_HEAD}`, { message: "Not Found" }, 404),
];
/** Every release call answers with the same refusal. */
const refusedReleases = ([status, body]: Refusal): readonly Stub[] => [
  stub(`/repos/acme/api/releases/latest`, body, status),
  stub(`/repos/acme/api/releases?per_page=100&page=1`, body, status),
  stub(`/repos/acme/api/releases`, body, status),
];

function releaseRefusedBy(id: string, title: string, refusal: Refusal) {
  return driveToMerging({
    id,
    title,
    stories: ["story-17", "story-18"],
    config: relConfig(),
    project: "api-proj",
    repo: REL_REPO,
    head: REL_HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...greenChecks(REL_HEAD),
        ...greenChecks(MERGE_SHA),
        ...mergedPulls(),
        ...refusedReleases(refusal),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      {
        expect: {
          states: { $o1: "release-blocked" },
          trail: {
            scope: "all",
            contains: [
              step("main-checking", "release-waiting"),
              step("release-waiting", "release-blocked"),
              observed("release.published", false),
            ],
            absent: [step("release-waiting", "released")],
          },
        },
      },
    );
}

export function buildOutcomeGithubGatesProofScenarios(): readonly NamedScenarioFile[] {
  const sizeRateLimited = sizeRefusedBy(
    "guild/c-001072-size-gate-rate-limit-refuses-and-wakes-the-lead",
    "A GitHub rate limit (403) on the size gate moves result-sizing to size-refused with no reading and no endless wait",
    "head-403",
    RATE_LIMITED,
  ).build();

  const sizeTooMany = sizeRefusedBy(
    "guild/c-001072-size-gate-429-refuses",
    "A GitHub 429 on the size gate moves result-sizing to size-refused",
    "head-429",
    TOO_MANY,
  ).build();

  const sizeUnauthorized = sizeRefusedBy(
    "guild/c-001072-size-gate-401-refuses",
    "A GitHub 401 on the size gate moves result-sizing to size-refused, naming no silent fallback",
    "head-401",
    UNAUTHORIZED,
  ).build();

  const sizeRetry = sizeRefusedBy(
    "guild/c-001072-retry-size-observes-again-and-does-not-pass-the-gate",
    "RetrySize re-enters result-sizing and observes again; a GitHub that still refuses sends the outcome back to size-refused, never to reading",
    "head-retry",
    RATE_LIMITED,
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: RETRY_SIZE },
      {
        expect: {
          states: { $o1: "size-refused" },
          trail: {
            ...NO_READING,
            contains: [step("size-refused", "result-sizing")],
            counts: [
              { match: { kind: "case-opened", protocol: "reading" }, equals: 0 },
              { match: step("result-sizing", "size-refused"), equals: 2 },
            ],
            absent: [step("result-sizing", "result-sized")],
          },
        },
      },
    )
    .build();

  const sizeStop = sizeRefusedBy(
    "guild/c-001072-size-refused-by-github-can-be-stopped",
    "The lead can Stop an outcome whose size gate GitHub keeps refusing, which escalates it",
    "head-stop",
    RATE_LIMITED,
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: STOP },
      { expect: { states: { $o1: "escalated" } } },
    )
    .build();

  const releaseRateLimited = releaseRefusedBy(
    "guild/c-001072-release-gate-rate-limit-blocks-and-wakes-the-lead",
    "A GitHub rate limit (403) on the release gate moves release-waiting to release-blocked, never to released",
    RATE_LIMITED,
  ).build();

  const releaseUnauthorized = releaseRefusedBy(
    "guild/c-001072-release-gate-401-blocks",
    "A GitHub 401 on the release gate moves release-waiting to release-blocked",
    UNAUTHORIZED,
  ).build();

  const releaseRetry = releaseRefusedBy(
    "guild/c-001072-retry-release-observes-again-and-does-not-release",
    "RetryRelease re-enters release-waiting and observes again; a GitHub that still refuses sends the outcome back to release-blocked, never to released",
    RATE_LIMITED,
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: RETRY_RELEASE },
      {
        expect: {
          states: { $o1: "release-blocked" },
          trail: {
            scope: "all",
            contains: [step("release-blocked", "release-waiting")],
            counts: [{ match: step("release-waiting", "release-blocked"), equals: 2 }],
            absent: [step("release-waiting", "released")],
          },
        },
      },
    )
    .build();

  const releaseStop = releaseRefusedBy(
    "guild/c-001072-release-blocked-by-github-can-be-stopped",
    "The lead can Stop an outcome whose release gate GitHub keeps refusing, which escalates it",
    RATE_LIMITED,
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: STOP },
      { expect: { states: { $o1: "escalated" } } },
    )
    .build();

  return [
    {
      fileName: "733-c-001072-size-gate-rate-limit-refuses-and-wakes-the-lead.scenario.json",
      scenario: sizeRateLimited,
    },
    { fileName: "734-c-001072-size-gate-429-refuses.scenario.json", scenario: sizeTooMany },
    { fileName: "735-c-001072-size-gate-401-refuses.scenario.json", scenario: sizeUnauthorized },
    {
      fileName: "736-c-001072-retry-size-observes-again-and-does-not-pass-the-gate.scenario.json",
      scenario: sizeRetry,
    },
    {
      fileName: "737-c-001072-size-refused-by-github-can-be-stopped.scenario.json",
      scenario: sizeStop,
    },
    {
      fileName: "738-c-001072-release-gate-rate-limit-blocks-and-wakes-the-lead.scenario.json",
      scenario: releaseRateLimited,
    },
    {
      fileName: "739-c-001072-release-gate-401-blocks.scenario.json",
      scenario: releaseUnauthorized,
    },
    {
      fileName: "740-c-001072-retry-release-observes-again-and-does-not-release.scenario.json",
      scenario: releaseRetry,
    },
    {
      fileName: "741-c-001072-release-blocked-by-github-can-be-stopped.scenario.json",
      scenario: releaseStop,
    },
  ];
}
