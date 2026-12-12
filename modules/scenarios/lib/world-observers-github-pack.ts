import type { TelarScenarioV1 } from "telar/scenario";
import { type AdmittedGuildConfig } from "../../config/index.ts";
import { bindChild, driveToMerging } from "./outcome-template.ts";

import {
  HEAD,
  MAIN_CI,
  MERGED_PULLS_7,
  MERGED_PULLS_TWO_BASES,
  MERGE_SHA_7,
  MERGE_SHA_MAIN,
  MERGE_SHA_NEWER,
  MERGE_SHA_OLDER,
  MERGE_SHA_RELEASE,
  PAGE_1_WITH_NEWER_MERGE,
  PAGE_2_WITH_OLDER_MERGE,
  RELEASE_PUBLISHED,
  checkRunStubs,
  fakeGithubConfig,
  nonGithubConfig,
  prFilesStub,
  pullStub,
  releaseStubs,
} from "./world-observers-fixtures.ts";

export function buildWorldObserverGithubScenarios(
  cfg: AdmittedGuildConfig,
): Readonly<
  Record<
    | "waitsForMerged"
    | "mergedObserved"
    | "releaseGateFollowsDefaultBranch"
    | "releaseGateReadsReportedMerge"
    | "mergeRefused"
    | "nonGithub"
    | "gitlabHttps"
    | "githubSshUrl"
    | "githubHttps",
    TelarScenarioV1
  >
> {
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

  return {
    waitsForMerged,
    mergedObserved,
    releaseGateFollowsDefaultBranch,
    releaseGateReadsReportedMerge,
    mergeRefused,
    nonGithub,
    gitlabHttps,
    githubSshUrl,
    githubHttps,
  };
}
