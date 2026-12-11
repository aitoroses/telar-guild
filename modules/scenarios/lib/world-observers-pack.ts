import { vitalSigns } from "../../queries/index.ts";
import { casesHashOf, measureTable } from "./measure-table.ts";
import { READY_BREAK, driveToMerging, driveToReading } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { buildWorldObserverGithubScenarios } from "./world-observers-github-pack.ts";
import {
  HEAD,
  MERGED_PULLS_2,
  MERGE_SHA_2,
  checkRunStubs,
  fakeGithubConfig,
  fakeGithubSeenConfig,
  prFilesStub,
  pullStub,
  releaseStubs,
} from "./world-observers-fixtures.ts";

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

  const gh = buildWorldObserverGithubScenarios(cfg);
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
            casesHashOf(evidence.spec),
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
      scenario: gh.waitsForMerged,
    },
    {
      fileName: "70-item3-github-pull-fake-github-merged.scenario.json",
      scenario: gh.mergedObserved,
    },
    {
      fileName: "76-story-17-release-gate-follows-default-branch-merge.scenario.json",
      scenario: gh.releaseGateFollowsDefaultBranch,
    },
    {
      fileName: "129-story-17-release-gate-reads-the-merge-github-merged-reported.scenario.json",
      scenario: gh.releaseGateReadsReportedMerge,
    },
    {
      fileName: "71-item3-refused-merge-keeps-merge-requested-with-escalation.scenario.json",
      scenario: gh.mergeRefused,
    },
    {
      fileName: "72-item3-non-github-repo-releases-on-lead-merge.scenario.json",
      scenario: gh.nonGithub,
    },
    {
      fileName: "73-item3-gitlab-https-releases-on-lead-merge.scenario.json",
      scenario: gh.gitlabHttps,
    },
    {
      fileName: "74-item3-ssh-github-waits-for-github-merged.scenario.json",
      scenario: gh.githubSshUrl,
    },
    {
      fileName: "75-item3-https-github-waits-for-github-merged.scenario.json",
      scenario: gh.githubHttps,
    },
  ];
}
