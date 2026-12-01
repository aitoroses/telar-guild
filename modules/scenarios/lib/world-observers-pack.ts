import {
  areaId,
  kindId,
  projectId,
  repoId,
  secretRef,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
  type CiAccess,
} from "../../config/index.ts";
import { ciDuration } from "../../queries/index.ts";
import { measureTable } from "./measure-table.ts";
import { driveToMerging } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const HEAD = "abc1234";

function fakeGithubConfig(ciAccess: CiAccess = { _tag: "Public" }): AdmittedGuildConfig {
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
            ciAccess,
            productionCheck: { _tag: "NotProductionReady", reason: "fake github ci scenario" },
          },
        ],
        doneWhen: "api builds and passes required GitHub checks",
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

function checkRunStubs(checkRuns: readonly Readonly<Record<string, unknown>>[]) {
  return [
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/commits/${HEAD}/check-runs`,
      status: 200,
      body: { check_runs: checkRuns },
    },
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/commits/${HEAD}/status`,
      status: 200,
      body: { statuses: [] },
    },
  ];
}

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
  })
    .world({
      network: checkRunStubs([
        { name: "build", status: "completed", conclusion: "success" },
        { name: "test", status: "completed", conclusion: "success" },
      ]),
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      {
        expect: {
          states: { $o1: "released" },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "ci.green",
                args: { repo: "api", head: HEAD },
                ok: true,
              },
            ],
          },
        },
      },
    )
    .build();

  const privateRepo = driveToMerging({
    id: "guild/ci-green-fake-github-token",
    title:
      "ci.green on a private repo: the repo's ciAccess token is granted on the GitHub origin and Merge is admitted",
    stories: ["story-17"],
    config: fakeGithubConfig({ _tag: "Token", secretRef: secretRef("gh_token") }),
    project: "api-proj",
    repo: "api",
    head: HEAD,
  })
    .world({
      network: checkRunStubs([
        { name: "build", status: "completed", conclusion: "success" },
        { name: "test", status: "completed", conclusion: "success" },
      ]),
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      {
        expect: {
          states: { $o1: "released" },
          trail: {
            scope: "all",
            contains: [{ kind: "check-observed", check: "ci.green", ok: true }],
          },
        },
      },
    )
    .build();

  const failed = driveToMerging({
    id: "guild/w46-ci-green-fake-github-failed",
    title: "ci.green from a fake GitHub: failed test check records false and refuses Merge",
    stories: ["story-17"],
    config: cfg,
    project: "api-proj",
    repo: "api",
    head: HEAD,
  })
    .world({
      network: checkRunStubs([
        { name: "build", status: "completed", conclusion: "success" },
        { name: "test", status: "completed", conclusion: "failure" },
      ]),
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "merging" },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "ci.green",
                args: { repo: "api", head: HEAD },
                ok: false,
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
      network: checkRunStubs([
        { name: "build", status: "completed", conclusion: "success" },
        { name: "test", status: "in_progress", conclusion: null },
      ]),
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "merging" },
          world: {
            awaitedChecks: [{ check: "ci.green", args: { repo: "api", head: HEAD } }],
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
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      {
        expect: {
          states: { $o1: "closing" },
          trail: {
            scope: "all",
            contains: [
              {
                kind: "check-observed",
                check: "ci.green",
                args: { repo: "api", head: HEAD },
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

  return [
    { fileName: "65-w46-ci-green-fake-github-green.scenario.json", scenario: green },
    { fileName: "78-ci-green-fake-github-token.scenario.json", scenario: privateRepo },
    { fileName: "66-w46-ci-green-fake-github-failed.scenario.json", scenario: failed },
    { fileName: "67-w46-ci-green-fake-github-pending.scenario.json", scenario: pending },
    {
      fileName: "68-w54-f3-observer-evidence-fake-github.scenario.json",
      scenario: evidence,
      queryProofs: [
        {
          query: ciDuration,
          rows: measureTable(
            "5bb35793077efc181b848c22a7ae38ee721a17eb7f9b4a608818b8ac0e759dea",
            "ci-duration  90000  1767225600000  c-000001  api-proj  api  -  -  -  -  -  -  -",
          ),
        },
      ],
    },
  ];
}
