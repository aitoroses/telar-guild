import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { vitalSigns } from "../../queries/index.ts";
import { measureTable } from "./measure-table.ts";
import { READY_BREAK, bindChild, driveToMerging, driveToReading } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const HEAD = "abc1234";
const MERGE_SHA_2 = "2".repeat(40);
const MERGE_SHA_7 = "7".repeat(40);
const MAIN_CI = {
  check: "ci.green",
  args: { repo: "api", head: HEAD, after: "", at: "merge-commit" },
} as const;
const RELEASE_PUBLISHED = {
  check: "release.published",
  args: { repo: "api", head: HEAD },
} as const;

function fakeGithubConfig(remote = "git@github.com:acme/api.git"): AdmittedGuildConfig {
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
            id: repoId("api"),
            remote,
            ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
            productionCheck: { _tag: "NotProductionReady", reason: "fake github ci scenario" },
          },
        ],
        doneWhen: "api builds and passes required GitHub checks",
        productionReady: false,
      },
    ],
  });
}

function nonGithubConfig(remote = "/local/path/local-svc"): AdmittedGuildConfig {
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
        id: projectId("local-proj"),
        area: areaId("core"),
        kinds: [kindId("service")],
        repos: [
          {
            ...baseRepo,
            id: repoId("local-svc"),
            remote,
            ci: { _tag: "NotApplicable", reason: "non-GitHub repo" },
            productionCheck: { _tag: "NotProductionReady", reason: "non-GitHub repo scenario" },
          },
        ],
        doneWhen: "non-GitHub repo ships on lead merge",
        productionReady: false,
      },
    ],
  });
}

function fakeGithubSeenConfig(): AdmittedGuildConfig {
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
            id: repoId("api"),
            remote: "git@github.com:acme/api.git",
            ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
            productionCheck: {
              _tag: "Endpoint",
              url: "https://api.acme.example/health",
              expectStatus: 200,
              versionField: "sha",
            },
          },
        ],
        doneWhen: "api passes GitHub CI checks and is observed live on its health endpoint",
        productionReady: true,
      },
    ],
  });
}

function checkRunStubs(checkRuns: readonly Readonly<Record<string, unknown>>[], sha = HEAD) {
  return [
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/commits/${sha}/check-runs`,
      status: 200,
      body: { check_runs: checkRuns },
    },
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/commits/${sha}/status`,
      status: 200,
      body: { statuses: [] },
    },
  ];
}

function pullStub(
  pulls: readonly Readonly<Record<string, unknown>>[],
  query = "?per_page=100&page=1",
) {
  return {
    scheme: "https" as const,
    authority: "api.github.com",
    method: "GET" as const,
    path: `/repos/acme/api/commits/${HEAD}/pulls${query}`,
    status: 200,
    body: pulls,
  };
}

function prFilesStub(prNumber: number) {
  return [
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/pulls/${String(prNumber)}/files?per_page=100&page=1`,
      status: 200,
      body: [{ filename: "src/app.ts", additions: 120, deletions: 60, changes: 180 }],
    },
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/contents/.gitattributes?ref=${HEAD}`,
      status: 404,
      body: { message: "Not Found" },
    },
  ];
}

function releaseStubs(mergeSha: string, tag = "v1.0.0", publishedAt = "2026-12-01T12:00:00Z") {
  return [
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: "/repos/acme/api/releases?per_page=100&page=1",
      status: 200,
      body: [
        {
          tag_name: tag,
          draft: false,
          prerelease: false,
          published_at: publishedAt,
          html_url: `https://github.com/acme/api/releases/tag/${tag}`,
        },
      ],
    },
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/compare/${mergeSha}...${tag}`,
      status: 200,
      body: { status: "ahead", ahead_by: 1, behind_by: 0 },
    },
  ];
}

const MERGED_PULLS_2 = [
  {
    number: 2,
    state: "closed",
    head: { sha: HEAD },
    base: { ref: "main" },
    html_url: "https://github.com/acme/api/pull/2",
    merged_at: "2026-11-30T10:02:00Z",
    merge_commit_sha: MERGE_SHA_2,
  },
];

const MERGE_SHA_RELEASE = "a".repeat(40);
const MERGE_SHA_MAIN = "b".repeat(40);
// One head merged twice: #11 into main with red CI, then #10 into a release branch with green CI.
const MERGED_PULLS_TWO_BASES = [
  {
    number: 10,
    state: "closed",
    head: { sha: HEAD },
    base: { ref: "release/1" },
    html_url: "https://github.com/acme/api/pull/10",
    merged_at: "2026-12-02T10:00:00Z",
    merge_commit_sha: MERGE_SHA_RELEASE,
  },
  {
    number: 11,
    state: "closed",
    head: { sha: HEAD },
    base: { ref: "main" },
    html_url: "https://github.com/acme/api/pull/11",
    merged_at: "2026-12-01T10:00:00Z",
    merge_commit_sha: MERGE_SHA_MAIN,
  },
];

const MERGE_SHA_NEWER = "c".repeat(40);
const MERGE_SHA_OLDER = "d".repeat(40);
const mergedIntoMain = (number: number, mergedAt: string, sha: string) => ({
  number,
  state: "closed",
  head: { sha: HEAD },
  base: { ref: "main" },
  html_url: `https://github.com/acme/api/pull/${number}`,
  merged_at: mergedAt,
  merge_commit_sha: sha,
});
// One head merged into main twice: page 1 holds 99 open pulls on other heads and the newer #21, page 2 the older #20.
const PAGE_1_WITH_NEWER_MERGE = [
  ...Array.from({ length: 99 }, (_, i) => ({
    number: 100 + i,
    state: "open",
    head: { sha: `${i}`.padStart(7, "e") },
    base: { ref: "main" },
    html_url: `https://github.com/acme/api/pull/${100 + i}`,
    merged_at: null,
    merge_commit_sha: null,
  })),
  mergedIntoMain(21, "2026-12-03T10:00:00Z", MERGE_SHA_NEWER),
];
const PAGE_2_WITH_OLDER_MERGE = [mergedIntoMain(20, "2026-12-01T10:00:00Z", MERGE_SHA_OLDER)];

const MERGED_PULLS_7 = [
  {
    number: 7,
    state: "closed",
    head: { sha: HEAD },
    base: { ref: "main" },
    html_url: "https://github.com/acme/api/pull/7",
    merged_at: "2026-12-01T10:00:00Z",
    merge_commit_sha: MERGE_SHA_7,
  },
];

export function buildWorldObserverScenarios(): readonly NamedScenarioFile[] {
  const cfg = fakeGithubConfig();

  const green = driveToMerging({
    id: "guild/w46-ci-green-fake-github-green",
    title: "ci.green from a fake GitHub: both required checks succeed and Merge is admitted",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "success" },
        ]),
        pullStub([
          {
            number: 1,
            state: "open",
            head: { sha: HEAD },
            base: { ref: "main" },
            html_url: "https://github.com/acme/api/pull/1",
            merged_at: null,
            merge_commit_sha: null,
          },
        ]),
        ...prFilesStub(1),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          world: {
            awaitedChecks: [{ check: "github.merged", args: { repo: "api", head: HEAD } }],
          },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "ci.green",
                args: { repo: "api", head: HEAD, after: "", at: "head" },
                ok: true,
              },
            ],
            absent: [{ kind: "check-observed", check: "github.merged" }],
          },
        },
      },
    )
    .build();

  const failed = driveToReading({
    id: "guild/w46-ci-green-fake-github-failed",
    title:
      "ci.green from a fake GitHub: failed test check transitions merging to ci-failed and wakes lead",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "failure" },
        ]),
        pullStub([
          {
            number: 3,
            state: "open",
            head: { sha: HEAD },
            base: { ref: "main" },
            html_url: "https://github.com/acme/api/pull/3",
            merged_at: null,
            merge_commit_sha: null,
          },
        ]),
        ...prFilesStub(3),
      ],
    })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      { case: "$r_rev", seat: "$rev_r", payload: READY_BREAK },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      {
        expect: {
          states: { $o1: "ci-failed" },
          debts: {
            $o1: {
              lead: {
                shape: "outcome-lead-answer",
                variants: ["RetryCi", "Reopen", "LeadEscalation"],
              },
            },
          },
          world: { awaitedChecks: [] },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "ci.green",
                args: { repo: "api", head: HEAD, after: "", at: "head" },
                ok: false,
              },
              {
                kind: "step-taken",
                case: "$o1",
                from: "merging",
                to: "ci-failed",
              },
            ],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $o1: "ci-failed" },
        },
      },
    )
    .build();

  const failedThenRerun = driveToMerging({
    id: "guild/story-17-ci-green-fake-github-latest-rerun-succeeds",
    title:
      "ci.green from a fake GitHub: a newer green rerun supersedes an earlier cancelled attempt on the same head",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          { id: 101, name: "build", status: "completed", conclusion: "success" },
          { id: 102, name: "test", status: "completed", conclusion: "cancelled" },
          { id: 103, name: "test", status: "completed", conclusion: "success" },
        ]),
        pullStub([
          {
            number: 9,
            state: "open",
            head: { sha: HEAD },
            base: { ref: "main" },
            html_url: "https://github.com/acme/api/pull/9",
            merged_at: null,
            merge_commit_sha: null,
          },
        ]),
        ...prFilesStub(9),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          world: {
            awaitedChecks: [{ check: "github.merged", args: { repo: "api", head: HEAD } }],
          },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "ci.green",
                args: { repo: "api", head: HEAD, after: "", at: "head" },
                ok: true,
              },
            ],
          },
        },
      },
    )
    .build();

  const pending = driveToMerging({
    id: "guild/w46-ci-green-fake-github-pending",
    title: "ci.green from a fake GitHub: pending test check returns null and nothing moves",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
  })
    .world({
      network: [
        ...checkRunStubs([
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "in_progress", conclusion: null },
        ]),
        // A pending head check still lists the head's pulls unpaged.
        pullStub([], ""),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "merging" },
          world: {
            awaitedChecks: [
              { check: "ci.green", args: { repo: "api", head: HEAD, after: "", at: "head" } },
            ],
          },
          trail: {
            scope: "all",
            absent: [{ kind: "check-observed", check: "ci.green" }],
          },
        },
      },
    )
    .build();

  const evidence = driveToMerging({
    id: "guild/w54-f3-observer-evidence-fake-github",
    title: "F3 observer evidence: fake GitHub records ci-duration and seen endpoint proof on trail",
    stories: ["story-17", "story-18"],
    config: fakeGithubSeenConfig(),
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          {
            id: 101,
            name: "build",
            status: "completed",
            conclusion: "success",
            html_url: "https://github.com/acme/api/runs/101",
            started_at: "2026-11-30T10:00:00Z",
            completed_at: "2026-11-30T10:00:40Z",
          },
          {
            id: 102,
            name: "test",
            status: "completed",
            conclusion: "success",
            html_url: "https://github.com/acme/api/runs/102",
            started_at: "2026-11-30T10:00:05Z",
            completed_at: "2026-11-30T10:01:30Z",
          },
        ]),
        ...checkRunStubs(
          [
            { name: "build", status: "completed", conclusion: "success" },
            { name: "test", status: "completed", conclusion: "success" },
          ],
          MERGE_SHA_2,
        ),
        pullStub(MERGED_PULLS_2),
        ...prFilesStub(2),
        ...releaseStubs(MERGE_SHA_2, "v1.0.0", "2026-11-30T10:05:00Z"),
        {
          scheme: "https" as const,
          authority: "api.acme.example",
          method: "GET" as const,
          path: "/health",
          status: 200,
          body: { sha: HEAD },
        },
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "closing" },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "ci.green",
                args: { repo: "api", head: HEAD, after: "", at: "head" },
                ok: true,
                evidence: {
                  durationMs: 90_000,
                  refs: [
                    {
                      kind: "check-run",
                      id: "101",
                      url: "https://github.com/acme/api/runs/101",
                    },
                    {
                      kind: "check-run",
                      id: "102",
                      url: "https://github.com/acme/api/runs/102",
                    },
                  ],
                },
              },
              {
                kind: "check-observed",
                check: "github.merged",
                args: { repo: "api", head: HEAD },
                ok: true,
                evidence: {
                  at: "2026-11-30T10:02:00.000Z",
                  refs: [
                    { kind: "pull-request", id: "2", url: "https://github.com/acme/api/pull/2" },
                    { kind: "commit", id: MERGE_SHA_2 },
                  ],
                },
              },
              {
                kind: "check-observed",
                check: "production.seen",
                args: { project: "api-proj", head: HEAD },
                ok: true,
                evidence: {
                  status: 200,
                  refs: [{ kind: "http", url: "https://api.acme.example/health" }],
                },
              },
            ],
          },
        },
      },
    )
    .build();

  const waitsForMerged = driveToMerging({
    id: "guild/item3-released-waits-for-github-merged",
    title: "released is not reached until github.merged is observed",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
  })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "api", head: HEAD, after: "", at: "head" },
      ok: true,
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          world: {
            awaitedChecks: [{ check: "github.merged", args: { repo: "api", head: HEAD } }],
          },
          trail: {
            scope: "all",
            absent: [{ kind: "check-observed", check: "github.merged" }],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", check: "github.merged", args: { repo: "api", head: HEAD }, ok: true },
      {
        expect: {
          states: { $o1: "main-checking" },
          world: { awaitedChecks: [MAIN_CI] },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "merge-requested", to: "main-checking" },
            ],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", ...MAIN_CI, ok: true },
      {
        expect: {
          states: { $o1: "release-waiting" },
          world: { awaitedChecks: [RELEASE_PUBLISHED] },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "main-checking", to: "release-waiting" },
            ],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", ...RELEASE_PUBLISHED, ok: true },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "release-waiting", to: "released" },
              { kind: "step-taken", case: "$o1", from: "released", to: "closed" },
            ],
          },
        },
      },
    )
    .build();

  const mergedObserved = driveToMerging({
    id: "guild/item3-github-pull-fake-github-merged",
    title: "fake GitHub merged PR records github.merged and advances to released",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "success" },
        ]),
        ...checkRunStubs(
          [
            { name: "build", status: "completed", conclusion: "success" },
            { name: "test", status: "completed", conclusion: "success" },
          ],
          MERGE_SHA_7,
        ),
        pullStub(MERGED_PULLS_7),
        ...prFilesStub(7),
        ...releaseStubs(MERGE_SHA_7, "v1.0.0", "2026-12-01T10:05:00Z"),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "github.merged",
                args: { repo: "api", head: HEAD },
                ok: true,
                evidence: {
                  at: "2026-12-01T10:00:00.000Z",
                  refs: [
                    { kind: "pull-request", id: "7", url: "https://github.com/acme/api/pull/7" },
                    { kind: "commit", id: MERGE_SHA_7 },
                  ],
                },
              },
              { kind: "check-observed", ...MAIN_CI, ok: true },
            ],
          },
        },
      },
    )
    .build();

  const releaseGateFollowsDefaultBranch = driveToMerging({
    id: "guild/story-17-release-gate-follows-default-branch-merge",
    title:
      "Two merged pulls share the head: the release gate reads CI on the default-branch merge and fails",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "success" },
        ]),
        pullStub(MERGED_PULLS_TWO_BASES),
        ...prFilesStub(11),
        ...checkRunStubs(
          [
            { name: "build", status: "completed", conclusion: "success" },
            { name: "test", status: "completed", conclusion: "success" },
          ],
          MERGE_SHA_RELEASE,
        ),
        ...checkRunStubs(
          [
            { name: "build", status: "completed", conclusion: "success" },
            { name: "test", status: "completed", conclusion: "failure" },
          ],
          MERGE_SHA_MAIN,
        ),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "main-failed" },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "github.merged",
                args: { repo: "api", head: HEAD },
                ok: true,
                evidence: {
                  at: "2026-12-01T10:00:00.000Z",
                  refs: [
                    { kind: "pull-request", id: "11", url: "https://github.com/acme/api/pull/11" },
                    { kind: "commit", id: MERGE_SHA_MAIN },
                  ],
                },
              },
              { kind: "check-observed", ...MAIN_CI, ok: false },
              { kind: "step-taken", case: "$o1", from: "main-checking", to: "main-failed" },
            ],
            absent: [{ kind: "step-taken", case: "$o1", to: "released" }],
          },
        },
      },
    )
    .build();

  const releaseGateReadsReportedMerge = driveToMerging({
    id: "guild/story-17-release-gate-reads-the-merge-github-merged-reported",
    title:
      "One head merged into main twice, the older merge on page 2: the release gate reads CI from the merge github.merged reported",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "success" },
        ]),
        pullStub(PAGE_1_WITH_NEWER_MERGE),
        pullStub(PAGE_2_WITH_OLDER_MERGE, "?per_page=100&page=2"),
        ...prFilesStub(21),
        ...checkRunStubs(
          [
            { name: "build", status: "completed", conclusion: "success" },
            { name: "test", status: "completed", conclusion: "failure" },
          ],
          MERGE_SHA_NEWER,
        ),
        ...checkRunStubs(
          [
            { name: "build", status: "completed", conclusion: "success" },
            { name: "test", status: "completed", conclusion: "success" },
          ],
          MERGE_SHA_OLDER,
        ),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "main-failed" },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "github.merged",
                args: { repo: "api", head: HEAD },
                ok: true,
                evidence: {
                  at: "2026-12-03T10:00:00.000Z",
                  refs: [
                    { kind: "pull-request", id: "21", url: "https://github.com/acme/api/pull/21" },
                    { kind: "commit", id: MERGE_SHA_NEWER },
                  ],
                },
              },
              { kind: "check-observed", ...MAIN_CI, ok: false },
              { kind: "step-taken", case: "$o1", from: "main-checking", to: "main-failed" },
            ],
            absent: [{ kind: "step-taken", case: "$o1", to: "released" }],
          },
        },
      },
    )
    .build();

  const mergeRefused = driveToMerging({
    id: "guild/item3-refused-merge-keeps-merge-requested-with-escalation",
    title: "closed unmerged PR leaves case in merge-requested with escalation open",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({
      network: [
        ...checkRunStubs([
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "success" },
        ]),
        pullStub([
          {
            number: 8,
            state: "closed",
            head: { sha: HEAD },
            base: { ref: "main" },
            html_url: "https://github.com/acme/api/pull/8",
            merged_at: null,
            merge_commit_sha: null,
          },
        ]),
        ...prFilesStub(8),
      ],
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          debts: {
            $o1: {
              lead: {
                shape: "outcome-lead-answer",
                variants: ["LeadEscalation", "Reopen"],
              },
            },
          },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "github.merged",
                args: { repo: "api", head: HEAD },
                ok: false,
              },
            ],
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "GitHub closed PR without merging",
          doneWhen: "Chief of staff decides how to proceed",
          area: "core",
          question: "PR #8 was closed unmerged; reopen or abandon?",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "merge-requested", $esc: "talking" },
        },
      },
    )
    .build();

  const nonGithub = driveToMerging({
    id: "guild/item3-non-github-repo-releases-on-lead-merge",
    title: "repo with no GitHub remote reaches released and auto-closes on lead Merge",
    stories: ["story-17"],
    config: nonGithubConfig(),
    project: "local-proj",
    repo: "local-svc",
    head: HEAD,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "all",
            contains: [
              { kind: "step-taken", case: "$o1", from: "merge-requested", to: "main-checking" },
              { kind: "step-taken", case: "$o1", from: "main-checking", to: "release-waiting" },
              { kind: "step-taken", case: "$o1", from: "release-waiting", to: "released" },
            ],
            absent: [
              { kind: "check-observed", check: "github.merged" },
              { kind: "check-observed", check: "ci.green" },
              { kind: "check-observed", check: "release.published" },
            ],
          },
        },
      },
    )
    .build();

  const gitlabHttps = driveToMerging({
    id: "guild/item3-gitlab-https-releases-on-lead-merge",
    title:
      "GitLab https remote reaches released and auto-closes on lead Merge without github.merged",
    stories: ["story-17"],
    config: nonGithubConfig("https://gitlab.com/acme/app.git"),
    project: "local-proj",
    repo: "local-svc",
    head: HEAD,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "all",
            contains: [
              { kind: "step-taken", case: "$o1", from: "merge-requested", to: "main-checking" },
              { kind: "step-taken", case: "$o1", from: "main-checking", to: "release-waiting" },
              { kind: "step-taken", case: "$o1", from: "release-waiting", to: "released" },
            ],
            absent: [
              { kind: "check-observed", check: "github.merged" },
              { kind: "check-observed", check: "ci.green" },
              { kind: "check-observed", check: "release.published" },
            ],
          },
        },
      },
    )
    .build();

  const githubSshUrl = driveToMerging({
    id: "guild/item3-ssh-github-waits-for-github-merged",
    title: "ssh:// github.com remote waits in merge-requested for github.merged",
    stories: ["story-17"],
    config: fakeGithubConfig("ssh://git@github.com/acme/api.git"),
    project: "api-proj",
    repo: "api",
    head: HEAD,
  })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "api", head: HEAD, after: "", at: "head" },
      ok: true,
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          world: {
            awaitedChecks: [{ check: "github.merged", args: { repo: "api", head: HEAD } }],
          },
          trail: {
            scope: "all",
            absent: [{ kind: "check-observed", check: "github.merged" }],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", check: "github.merged", args: { repo: "api", head: HEAD }, ok: true },
      {
        expect: {
          states: { $o1: "main-checking" },
          world: { awaitedChecks: [MAIN_CI] },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "merge-requested", to: "main-checking" },
            ],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", ...MAIN_CI, ok: true },
      {
        expect: {
          states: { $o1: "release-waiting" },
          world: { awaitedChecks: [RELEASE_PUBLISHED] },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "main-checking", to: "release-waiting" },
            ],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", ...RELEASE_PUBLISHED, ok: true },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "release-waiting", to: "released" },
            ],
          },
        },
      },
    )
    .build();

  const githubHttps = driveToMerging({
    id: "guild/item3-https-github-waits-for-github-merged",
    title: "https:// github.com remote waits in merge-requested for github.merged",
    stories: ["story-17"],
    config: fakeGithubConfig("https://github.com/acme/api.git"),
    project: "api-proj",
    repo: "api",
    head: HEAD,
  })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "api", head: HEAD, after: "", at: "head" },
      ok: true,
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          world: {
            awaitedChecks: [{ check: "github.merged", args: { repo: "api", head: HEAD } }],
          },
          trail: {
            scope: "all",
            absent: [{ kind: "check-observed", check: "github.merged" }],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", check: "github.merged", args: { repo: "api", head: HEAD }, ok: true },
      {
        expect: {
          states: { $o1: "main-checking" },
          world: { awaitedChecks: [MAIN_CI] },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "merge-requested", to: "main-checking" },
            ],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", ...MAIN_CI, ok: true },
      {
        expect: {
          states: { $o1: "release-waiting" },
          world: { awaitedChecks: [RELEASE_PUBLISHED] },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "main-checking", to: "release-waiting" },
            ],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", ...RELEASE_PUBLISHED, ok: true },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "release-waiting", to: "released" },
            ],
          },
        },
      },
    )
    .build();

  return [
    { fileName: "65-w46-ci-green-fake-github-green.scenario.json", scenario: green },
    { fileName: "66-w46-ci-green-fake-github-failed.scenario.json", scenario: failed },
    {
      fileName: "90-story-17-ci-green-fake-github-latest-rerun-succeeds.scenario.json",
      scenario: failedThenRerun,
    },
    { fileName: "67-w46-ci-green-fake-github-pending.scenario.json", scenario: pending },
    {
      fileName: "68-w54-f3-observer-evidence-fake-github.scenario.json",
      scenario: evidence,
      queryProofs: [
        {
          view: vitalSigns,
          rows: measureTable(
            "7addb54affc14aef7c5793506540162a0d0a43e6c36a04d7676121e1078f7cc1",
            `
            ci-duration      90000  1767225600000  c-000001  api-proj  api  -          -         -      -                 -  -  -
            estimate-ratio   0.75   1767225600000  c-000001  api-proj  api  builder    s-000002  case   c-000001          -  -  -
            first-pass-rate  1      1767225600000  c-000001  api-proj  api  builder    s-000002  case   c-000001          -  -  -
            lines-pruned     60     1767225600000  c-000001  api-proj  api  builder    s-000002  case   c-000001          -  -  -
            order-to-seen    0      1767225600000  c-000001  api-proj  api  -          -         -      -                 -  -  -
            reopen-rate      0      1767225600000  c-000001  api-proj  api  lead       s-000001  field  project=api-proj  -  -  -
            review-rounds    1      1767225600000  c-000001  api-proj  api  builder    s-000002  case   c-000001          -  -  -
            user-touches     0      1767225600000  c-000001  api-proj  api  user       -         -      -                 -  -  -
            wait-by-role     0      1767225600000  c-000001  api-proj  api  architect  s-000003  field  project=api-proj  -  -  -
            wait-by-role     0      1767225600000  c-000001  api-proj  api  builder    s-000002  case   c-000001          -  -  -
            wait-by-role     0      1767225600000  c-000001  api-proj  api  lead       s-000001  field  project=api-proj  -  -  -
            wait-by-role     0      1767225600000  c-000001  api-proj  api  lead       s-000001  field  project=api-proj  -  -  -
            wait-by-role     0      1767225600000  c-000001  api-proj  api  lead       s-000001  field  project=api-proj  -  -  -
            wait-by-role     0      1767225600000  c-000002  api-proj  api  reviewer   s-000004  case   c-000002          -  -  -
            `,
          ),
        },
      ],
    },
    {
      fileName: "69-item3-released-waits-for-github-merged.scenario.json",
      scenario: waitsForMerged,
    },
    { fileName: "70-item3-github-pull-fake-github-merged.scenario.json", scenario: mergedObserved },
    {
      fileName: "76-story-17-release-gate-follows-default-branch-merge.scenario.json",
      scenario: releaseGateFollowsDefaultBranch,
    },
    {
      fileName: "129-story-17-release-gate-reads-the-merge-github-merged-reported.scenario.json",
      scenario: releaseGateReadsReportedMerge,
    },
    {
      fileName: "71-item3-refused-merge-keeps-merge-requested-with-escalation.scenario.json",
      scenario: mergeRefused,
    },
    {
      fileName: "72-item3-non-github-repo-releases-on-lead-merge.scenario.json",
      scenario: nonGithub,
    },
    {
      fileName: "73-item3-gitlab-https-releases-on-lead-merge.scenario.json",
      scenario: gitlabHttps,
    },
    {
      fileName: "74-item3-ssh-github-waits-for-github-merged.scenario.json",
      scenario: githubSshUrl,
    },
    {
      fileName: "75-item3-https-github-waits-for-github-merged.scenario.json",
      scenario: githubHttps,
    },
  ];
}
