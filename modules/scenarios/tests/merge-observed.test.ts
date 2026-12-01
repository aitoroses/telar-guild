import { describe, expect, it } from "vitest";
import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { bindChild, driveToMerging } from "../index.ts";
import { guildTelarTest } from "./telar.ts";

const HEAD = "abc1234";

function githubConfig(remote = "git@github.com:acme/api.git"): AdmittedGuildConfig {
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
            productionCheck: { _tag: "NotProductionReady", reason: "merge observed scenario" },
          },
        ],
        doneWhen: "api builds and merges on GitHub",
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

function githubStubs(pulls: readonly Readonly<Record<string, unknown>>[]) {
  return [
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/commits/${HEAD}/check-runs`,
      status: 200,
      body: {
        check_runs: [
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "success" },
        ],
      },
    },
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/commits/${HEAD}/status`,
      status: 200,
      body: { statuses: [] },
    },
    {
      scheme: "https" as const,
      authority: "api.github.com",
      method: "GET" as const,
      path: `/repos/acme/api/commits/${HEAD}/pulls`,
      status: 200,
      body: pulls,
    },
  ];
}

describe("outcome merge is observed via github.merged", () => {
  it("waits in merge-requested until github.merged is observed, escalates when closed unmerged, and falls back for non-GitHub repos", () => {
    const cfg = githubConfig();

    const waitsForMerged = driveToMerging({
      id: "guild/item3-released-waits-for-github-merged",
      title: "released is not reached until github.merged is observed",
      stories: ["story-17"],
      config: cfg,
      project: "api-proj",
      repo: "api",
      head: HEAD,
    })
      .worldEvent({ kind: "check", check: "ci.green", args: { repo: "api", head: HEAD }, ok: true })
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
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
            states: { $o1: "released" },
            trail: {
              scope: "step",
              contains: [
                { kind: "step-taken", case: "$o1", from: "merge-requested", to: "released" },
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
    })
      .world({
        network: githubStubs([
          {
            number: 7,
            state: "closed",
            head: { sha: HEAD },
            html_url: "https://github.com/acme/api/pull/7",
            merged_at: "2026-12-01T10:00:00Z",
            merge_commit_sha: "merge999",
          },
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
                  check: "github.merged",
                  args: { repo: "api", head: HEAD },
                  ok: true,
                  evidence: {
                    at: "2026-12-01T10:00:00.000Z",
                    refs: [
                      { kind: "pull-request", id: "7", url: "https://github.com/acme/api/pull/7" },
                      { kind: "commit", id: "merge999" },
                    ],
                  },
                },
              ],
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
    })
      .world({
        network: githubStubs([
          {
            number: 8,
            state: "closed",
            head: { sha: HEAD },
            html_url: "https://github.com/acme/api/pull/8",
            merged_at: null,
            merge_commit_sha: null,
          },
        ]),
      })
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
        {
          expect: {
            states: { $o1: "merge-requested" },
            debts: {
              $o1: { lead: { shape: "outcome-lead-answer", variants: ["LeadEscalation"] } },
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
      title: "repo with no GitHub remote reaches released on lead Merge",
      stories: ["story-17"],
      config: nonGithubConfig(),
      project: "local-proj",
      repo: "local-svc",
      head: HEAD,
    })
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
        {
          expect: {
            states: { $o1: "released" },
            trail: {
              scope: "all",
              absent: [{ kind: "check-observed", check: "github.merged" }],
            },
          },
        },
      )
      .build();

    const gitlabHttps = driveToMerging({
      id: "guild/item3-gitlab-https-releases-on-lead-merge",
      title: "GitLab https remote reaches released on lead Merge without github.merged",
      stories: ["story-17"],
      config: nonGithubConfig("https://gitlab.com/acme/app.git"),
      project: "local-proj",
      repo: "local-svc",
      head: HEAD,
    })
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
        {
          expect: {
            states: { $o1: "released" },
            trail: {
              scope: "all",
              absent: [{ kind: "check-observed", check: "github.merged" }],
            },
          },
        },
      )
      .build();

    const githubSshUrl = driveToMerging({
      id: "guild/item3-ssh-github-waits-for-github-merged",
      title: "ssh:// github.com remote waits in merge-requested for github.merged",
      stories: ["story-17"],
      config: githubConfig("ssh://git@github.com/acme/api.git"),
      project: "api-proj",
      repo: "api",
      head: HEAD,
    })
      .worldEvent({ kind: "check", check: "ci.green", args: { repo: "api", head: HEAD }, ok: true })
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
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
            states: { $o1: "released" },
          },
        },
      )
      .build();

    const githubHttps = driveToMerging({
      id: "guild/item3-https-github-waits-for-github-merged",
      title: "https:// github.com remote waits in merge-requested for github.merged",
      stories: ["story-17"],
      config: githubConfig("https://github.com/acme/api.git"),
      project: "api-proj",
      repo: "api",
      head: HEAD,
    })
      .worldEvent({ kind: "check", check: "ci.green", args: { repo: "api", head: HEAD }, ok: true })
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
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
            states: { $o1: "released" },
          },
        },
      )
      .build();

    const run = guildTelarTest([
      waitsForMerged,
      mergedObserved,
      mergeRefused,
      nonGithub,
      gitlabHttps,
      githubSshUrl,
      githubHttps,
    ]);
    expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stdout).toContain("PASSED test 0 (guild/item3-released-waits-for-github-merged");
    expect(run.stdout).toContain("PASSED test 1 (guild/item3-github-pull-fake-github-merged");
    expect(run.stdout).toContain(
      "PASSED test 2 (guild/item3-refused-merge-keeps-merge-requested-with-escalation",
    );
    expect(run.stdout).toContain(
      "PASSED test 3 (guild/item3-non-github-repo-releases-on-lead-merge",
    );
    expect(run.stdout).toContain("PASSED test 4 (guild/item3-gitlab-https-releases-on-lead-merge");
    expect(run.stdout).toContain("PASSED test 5 (guild/item3-ssh-github-waits-for-github-merged");
    expect(run.stdout).toContain("PASSED test 6 (guild/item3-https-github-waits-for-github-merged");
  });
});
