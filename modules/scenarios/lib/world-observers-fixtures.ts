import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";

export const HEAD: string = "abc1234";
export const MERGE_SHA_2: string = "2".repeat(40);
export const MERGE_SHA_7: string = "7".repeat(40);
export const MAIN_CI: {
  readonly check: "ci.green";
  readonly args: {
    readonly repo: "api";
    readonly head: string;
    readonly after: "";
    readonly at: "merge-commit";
  };
} = {
  check: "ci.green",
  args: { repo: "api", head: HEAD, after: "", at: "merge-commit" },
};
export const RELEASE_PUBLISHED: {
  readonly check: "release.published";
  readonly args: { readonly repo: "api"; readonly head: string; readonly attempt: "" };
} = {
  check: "release.published",
  args: { repo: "api", head: HEAD, attempt: "" },
};

export function fakeGithubConfig(remote = "git@github.com:acme/api.git"): AdmittedGuildConfig {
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

export function nonGithubConfig(remote = "/local/path/local-svc"): AdmittedGuildConfig {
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

export function fakeGithubSeenConfig(): AdmittedGuildConfig {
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

export type StubHttpEntry = {
  readonly scheme: "https";
  readonly authority: string;
  readonly method: "GET";
  readonly path: string;
  readonly status: number;
  readonly body: unknown;
};

export function checkRunStubs(
  checkRuns: readonly Readonly<Record<string, unknown>>[],
  sha: string = HEAD,
): readonly [StubHttpEntry, StubHttpEntry] {
  return [
    {
      scheme: "https",
      authority: "api.github.com",
      method: "GET",
      path: `/repos/acme/api/commits/${sha}/check-runs`,
      status: 200,
      body: { check_runs: checkRuns },
    },
    {
      scheme: "https",
      authority: "api.github.com",
      method: "GET",
      path: `/repos/acme/api/commits/${sha}/status`,
      status: 200,
      body: { statuses: [] },
    },
  ];
}

export function pullStub(
  pulls: readonly Readonly<Record<string, unknown>>[],
  query = "?per_page=100&page=1",
): StubHttpEntry {
  return {
    scheme: "https",
    authority: "api.github.com",
    method: "GET",
    path: `/repos/acme/api/commits/${HEAD}/pulls${query}`,
    status: 200,
    body: pulls,
  };
}

export function prFilesStub(prNumber: number): readonly [StubHttpEntry, StubHttpEntry] {
  return [
    {
      scheme: "https",
      authority: "api.github.com",
      method: "GET",
      path: `/repos/acme/api/pulls/${String(prNumber)}/files?per_page=100&page=1`,
      status: 200,
      body: [{ filename: "src/app.ts", additions: 120, deletions: 60, changes: 180 }],
    },
    {
      scheme: "https",
      authority: "api.github.com",
      method: "GET",
      path: `/repos/acme/api/contents/.gitattributes?ref=${HEAD}`,
      status: 404,
      body: { message: "Not Found" },
    },
  ];
}

export function releaseStubs(
  mergeSha: string,
  tag = "v1.0.0",
  publishedAt = "2026-12-01T12:00:00Z",
): readonly [StubHttpEntry, StubHttpEntry] {
  return [
    {
      scheme: "https",
      authority: "api.github.com",
      method: "GET",
      path: "/repos/acme/api/releases/latest",
      status: 200,
      body: {
        tag_name: tag,
        draft: false,
        prerelease: false,
        published_at: publishedAt,
        html_url: `https://github.com/acme/api/releases/tag/${tag}`,
      },
    },
    {
      scheme: "https",
      authority: "api.github.com",
      method: "GET",
      path: `/repos/acme/api/compare/${mergeSha}...${tag}`,
      status: 200,
      body: { status: "ahead", ahead_by: 1, behind_by: 0 },
    },
  ];
}

export type PullStubRecord = Readonly<Record<string, unknown>>;

export const MERGED_PULLS_2: readonly PullStubRecord[] = [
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

export const MERGE_SHA_RELEASE: string = "a".repeat(40);
export const MERGE_SHA_MAIN: string = "b".repeat(40);
// One head merged twice: #11 into main with red CI, then #10 into a release branch with green CI.
export const MERGED_PULLS_TWO_BASES: readonly PullStubRecord[] = [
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

export const MERGE_SHA_NEWER: string = "c".repeat(40);
export const MERGE_SHA_OLDER: string = "d".repeat(40);
export const mergedIntoMain = (number: number, mergedAt: string, sha: string): PullStubRecord => ({
  number,
  state: "closed",
  head: { sha: HEAD },
  base: { ref: "main" },
  html_url: `https://github.com/acme/api/pull/${number}`,
  merged_at: mergedAt,
  merge_commit_sha: sha,
});
// One head merged into main twice: page 1 holds 99 open pulls on other heads and the newer #21, page 2 the older #20.
export const PAGE_1_WITH_NEWER_MERGE: readonly PullStubRecord[] = [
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
export const PAGE_2_WITH_OLDER_MERGE: readonly PullStubRecord[] = [
  mergedIntoMain(20, "2026-12-01T10:00:00Z", MERGE_SHA_OLDER),
];

export const MERGED_PULLS_7: readonly PullStubRecord[] = [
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
