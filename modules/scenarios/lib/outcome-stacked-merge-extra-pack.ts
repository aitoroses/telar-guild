import type { TelarSpecV1 } from "telar/spec";
import type { AdmittedGuildConfig } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { bindChild } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import {
  buildStackedBatch3,
  buildStackedBatch5,
  type StackedBatchEntry,
} from "./outcome-stacked-merge-batch.ts";
import {
  BASE_PREDECESSOR,
  CHANGED_TREE,
  FINAL_HEAD,
  RECONCILE_PAYLOAD,
  REVIEWED_HEAD,
  SQUASH_SHA,
  checksStubs,
  driveLegacyReopenExhaustedToMergeRequested,
  driveLegacyToMergeRequested,
  ghStub,
  mergedStackedPrObject,
  releaseStubs,
  stackedMergeConfig,
  validStackedGraphStubs,
  type NetStub,
} from "./outcome-stacked-merge-fixtures.ts";

const step = <const C extends string>(caseRef: C, from: string, to: string) =>
  ({ kind: "step-taken", case: caseRef, from, to }) as const;

const sha = (hex: string) => hex.repeat(40);

function assocEntry(input: {
  readonly label: string;
  readonly prNumber: number;
  readonly head: string;
  readonly finalHead: string;
  readonly squash: string;
  readonly listOverride: Readonly<Record<string, unknown>>;
  readonly omitMerged?: boolean;
}): StackedBatchEntry {
  const base = mergedStackedPrObject({
    number: input.prNumber,
    html_url: `https://github.com/acme/core/pull/${String(input.prNumber)}`,
    merge_commit_sha: input.squash,
    head: { sha: input.finalHead, repo: { full_name: "acme/core" } },
    base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
    ...input.listOverride,
  });
  const listPr = input.omitMerged ? (({ merged: _m, ...rest }) => rest)(base) : base;
  return {
    label: input.label,
    head: input.head,
    prNumber: input.prNumber,
    finalHead: input.finalHead,
    squash: input.squash,
    expectOutcome: "refused",
    postMergeNetwork: [
      ...validStackedGraphStubs({
        head: input.head,
        prNumber: input.prNumber,
        finalHead: input.finalHead,
        squash: input.squash,
        pulls: [listPr],
      }),
      ...checksStubs(input.head, "success"),
      ...checksStubs(input.finalHead, "success"),
    ],
  };
}

function assocRefusalsScenario(cfg: AdmittedGuildConfig, currentSpec: TelarSpecV1) {
  return buildStackedBatch5({
    id: "guild/story-17-stacked-merge-reconcile-assoc-refusals",
    title:
      "Story 17: conflicting head.repo, base.repo, merged=false, base.sha, or merged_at on commits/H/pulls refuses reconciliation without main CI",
    cfg,
    currentSpec,
    entries: [
      assocEntry({
        label: "Conflicting head.repo on commits/H/pulls",
        prNumber: 723,
        head: sha("1"),
        finalHead: sha("2"),
        squash: sha("3"),
        listOverride: { head: { sha: sha("2"), repo: { full_name: "other/repo" } } },
      }),
      assocEntry({
        label: "Conflicting base.repo on commits/H/pulls",
        prNumber: 724,
        head: sha("4"),
        finalHead: sha("5"),
        squash: sha("6"),
        listOverride: {
          base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "other/repo" } },
        },
      }),
      assocEntry({
        label: "Explicit merged=false on commits/H/pulls",
        prNumber: 725,
        head: sha("7"),
        finalHead: sha("8"),
        squash: sha("9"),
        listOverride: { merged: false },
      }),
      assocEntry({
        label: "Mismatched base.sha on commits/H/pulls vs pulls/N",
        prNumber: 726,
        head: sha("a"),
        finalHead: sha("b"),
        squash: sha("c"),
        listOverride: {
          base: { ref: "main", sha: CHANGED_TREE, repo: { full_name: "acme/core" } },
        },
      }),
      assocEntry({
        label: "Conflicting merged_at on commits/H/pulls (merged omitted) vs pulls/N",
        prNumber: 727,
        head: sha("d"),
        finalHead: sha("e"),
        squash: sha("f"),
        listOverride: { merged_at: "2026-12-14T16:31:00Z" },
        omitMerged: true,
      }),
    ],
  });
}

function strictReleaseEntry(
  repo: string,
  prNumber: number,
  head: string,
  finalHead: string,
  squash: string,
  label: string,
  assets: readonly unknown[],
): StackedBatchEntry {
  return {
    label,
    repo,
    head,
    prNumber,
    finalHead,
    squash,
    expectOutcome: "release-waiting",
    postMergeNetwork: [
      ...validStackedGraphStubs({ repoName: repo, head, prNumber, finalHead, squash }),
      ...checksStubs(head, "success", "2026-12-14T16:40:00Z", "api.github.com", repo),
      ...checksStubs(finalHead, "success", "2026-12-14T16:40:00Z", "api.github.com", repo),
      ...checksStubs(squash, "success", "2026-12-14T16:40:00Z", "api.github.com", repo),
      ...releaseStubs({ repoName: repo, squash, assets }),
    ],
  };
}

function strictReleaseAssetRefusalsScenario() {
  const multiCfg = stackedMergeConfig(["core", "core-b", "core-c"]);
  const multiSpec = guildInstallation(multiCfg);
  return buildStackedBatch3({
    id: "guild/story-17-stacked-merge-reconcile-release-asset-refusals",
    title:
      "Story 17: strict release check keeps release-waiting on missing upload state, wrong-repo URL, or non-GitHub URL",
    cfg: multiCfg,
    currentSpec: multiSpec,
    entries: [
      strictReleaseEntry(
        "core",
        723,
        sha("1"),
        sha("2"),
        sha("3"),
        "Missing upload state holds release-waiting",
        [
          {
            name: "core-linux-x86_64.tar.gz",
            size: 4_194_304,
            browser_download_url:
              "https://github.com/acme/core/releases/download/v6.49.0/core-linux-x86_64.tar.gz",
          },
        ],
      ),
      strictReleaseEntry(
        "core-b",
        724,
        sha("4"),
        sha("5"),
        sha("6"),
        "Wrong-repo download URL holds release-waiting",
        [
          {
            name: "core-b-linux-x86_64.tar.gz",
            state: "uploaded",
            size: 4_194_304,
            browser_download_url:
              "https://github.com/other/repo/releases/download/v6.49.0/core-b-linux-x86_64.tar.gz",
          },
        ],
      ),
      strictReleaseEntry(
        "core-c",
        725,
        sha("7"),
        sha("8"),
        sha("9"),
        "Non-GitHub download URL holds release-waiting",
        [
          {
            name: "other.tgz",
            state: "uploaded",
            size: 4_194_304,
            browser_download_url: "https://example.org/other.tgz",
          },
        ],
      ),
    ],
  });
}

const GRANT_EXTRA_PAYLOAD = {
  _tag: "GrantExtraStackReconcile" as const,
  finalHead: FINAL_HEAD,
  squash: SQUASH_SHA,
  decisions: [
    {
      decision: "Grant one final verified reconciliation on PR 723",
      why: "Original 10 lead attempts used wrong SHAs; resume through full checks",
      evidence: [{ kind: "pull-request", id: "723", title: "Merged stacked PR" }],
    },
  ],
};

function driveExhaustedToGrantReady(
  cfg: AdmittedGuildConfig,
  currentSpec: TelarSpecV1,
  input: {
    readonly id: string;
    readonly title: string;
    readonly postMergeNetwork: readonly NetStub[];
    readonly wrongFinalHead?: string;
  },
) {
  let builder = driveLegacyToMergeRequested({
    id: input.id,
    title: input.title,
    cfg,
    postMergeNetwork: input.postMergeNetwork,
  }).adopt(
    { spec: currentSpec },
    { expect: { states: { $o1: "merge-requested" }, data: { $o1: { originalPrNumber: "723" } } } },
  );
  const wrongHead = input.wrongFinalHead ?? FINAL_HEAD;
  for (let i = 0; i < 10; i += 1) {
    const wrongSquash = `${String(i)}${"a".repeat(39)}`;
    builder = builder.answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD(wrongHead, wrongSquash) },
      { expect: { states: { $o1: "merge-requested" } } },
    );
  }
  return builder
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      { expect: { result: { ok: false }, states: { $o1: "merge-requested" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question:
            "stack-reconciles bound reached after 10 refused attempts; grant verified retry",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "merge-requested" } },
          trail: {
            scope: "step",
            contains: [step("$o1", "merge-requested", "escalated")],
          },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: {
          _tag: "CloseRequest",
          reason: "Granting one final verified stacked-merge reconciliation.",
        },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    );
}

function boundExhaustedScenario(cfg: AdmittedGuildConfig, currentSpec: TelarSpecV1) {
  const fullGreenPostMerge: readonly NetStub[] = [
    ...validStackedGraphStubs(),
    ...checksStubs(REVIEWED_HEAD, "success"),
    ...checksStubs(FINAL_HEAD, "success"),
    ...checksStubs(SQUASH_SHA, "success"),
    ...releaseStubs(),
  ];
  return driveExhaustedToGrantReady(cfg, currentSpec, {
    id: "guild/story-17-stacked-merge-reconcile-bound-exhausted",
    title:
      "Story 17: exhausting 10 ReconcileStack requests escalates via LoopEscalation and resumes once via GrantExtraStackReconcile",
    postMergeNetwork: fullGreenPostMerge,
  })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_PAYLOAD },
      {
        expect: {
          states: { $o1: "closed" },
          data: {
            $o1: {
              head: REVIEWED_HEAD,
              mainTarget: SQUASH_SHA,
              mainAt: "head",
              mergeMode: "stacked",
            },
          },
          trail: {
            scope: "step",
            contains: [
              step("$o1", "escalated", "stack-verifying"),
              step("$o1", "stack-verifying", "main-checking"),
              step("$o1", "main-checking", "release-waiting"),
              step("$o1", "release-waiting", "released"),
              step("$o1", "released", "closed"),
              { kind: "check-observed", check: "github.merged", ok: true },
              { kind: "check-observed", check: "release.published", ok: true },
            ],
          },
        },
      },
    )
    .build();
}

function grantCancelAfterGrantScenario(
  cfg: AdmittedGuildConfig,
  currentSpec: TelarSpecV1,
  ciConclusion: "pending" | "failure",
) {
  const wrongFinalHead = sha("c");
  const expectedPostGrantState = ciConclusion === "pending" ? "stack-verifying" : "stack-ci-failed";
  return driveExhaustedToGrantReady(cfg, currentSpec, {
    id:
      ciConclusion === "pending"
        ? "guild/story-17-stacked-merge-reconcile-grant-cancel-pending"
        : "guild/story-17-stacked-merge-reconcile-grant-cancel-ci-failed",
    title:
      ciConclusion === "pending"
        ? "Story 17: CancelReconcileStack from stack-verifying succeeds after GrantExtraStackReconcile with pending CI and forbids a second grant"
        : "Story 17: CancelReconcileStack from stack-ci-failed succeeds after GrantExtraStackReconcile with failed CI and forbids a second grant",
    wrongFinalHead,
    postMergeNetwork: [
      ...validStackedGraphStubs(),
      ...checksStubs(REVIEWED_HEAD, "success"),
      ...checksStubs(wrongFinalHead, "success"),
      ...checksStubs(FINAL_HEAD, ciConclusion, "2026-12-14T16:59:00Z"),
    ],
  })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_PAYLOAD },
      {
        expect: {
          states: { $o1: expectedPostGrantState },
          trail: {
            scope: "step",
            contains: [step("$o1", "escalated", "stack-verifying")],
            absent: [step("$o1", "stack-verifying", "main-checking")],
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "CancelReconcileStack",
          reason: `Cancelling granted stacked reconciliation after ${ciConclusion} final-head CI`,
          decisions: [
            {
              decision: `Cancel granted reconciliation on PR 723 with ${ciConclusion} CI`,
              why: "Return cleanly to merge-requested without stranding the outcome",
              evidence: [{ kind: "pull-request", id: "723", title: "Merged stacked PR" }],
            },
          ],
        },
      },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: {
            $o1: {
              stackRequest: "",
              stackFinalHead: "",
              stackSquash: "",
              ciAfter: "",
              mergeMode: "ordinary",
            },
          },
          trail: {
            scope: "step",
            contains: [
              step("$o1", expectedPostGrantState, "stack-cancelling"),
              step("$o1", "stack-cancelling", "merge-requested"),
            ],
            absent: [step("$o1", "stack-verifying", "main-checking")],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      { expect: { result: { ok: false }, states: { $o1: "merge-requested" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Re-escalating after post-grant cancellation; no second grant may be admitted",
        },
      },
      {
        bind: { $esc2: bindChild("escalation") },
        expect: { states: { $o1: "escalated", $esc2: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc2",
        seat: "$cos",
        payload: {
          _tag: "CloseRequest",
          reason: "Closing second escalation to test one-shot guard.",
        },
      },
      { expect: { states: { $esc2: "closed", $o1: "escalated" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_PAYLOAD },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "escalated" },
          trail: {
            scope: "step",
            absent: [step("$o1", "escalated", "stack-verifying")],
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "EndEscalation",
          reason:
            "Confirmed one-shot grant cannot fire a second time after post-grant cancellation.",
        },
      },
      { expect: { states: { $o1: "escalation-closed" } } },
    )
    .build();
}

function grantRefusedUnexhaustedScenario(cfg: AdmittedGuildConfig, currentSpec: TelarSpecV1) {
  const closedUnmerged = {
    number: 723,
    html_url: "https://github.com/acme/core/pull/723",
    state: "closed",
    merged_at: null,
    merge_commit_sha: null,
    head: { sha: REVIEWED_HEAD, repo: { full_name: "acme/core" } },
    base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
  };
  return driveLegacyReopenExhaustedToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-grant-refused-unexhausted",
    title:
      "Story 17: GrantExtraStackReconcile is refused after merge-reopen LoopEscalation when stack-reconciles remain",
    cfg,
    postMergeNetwork: [
      ghStub(`/repos/acme/core/commits/${REVIEWED_HEAD}/pulls?per_page=100&page=1`, [
        closedUnmerged,
      ]),
      ghStub(`/repos/acme/core/commits/${REVIEWED_HEAD}/pulls`, [closedUnmerged]),
      ...checksStubs(REVIEWED_HEAD, "success"),
    ],
  })
    .adopt(
      { spec: currentSpec },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: { $o1: { originalPrNumber: "723", originalPrHead: REVIEWED_HEAD } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Merge reopen bound reached with GitHub reporting PR closed unmerged",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "merge-requested" } },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Closing escalation before resolution." },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "GrantExtraStackReconcile",
          finalHead: FINAL_HEAD,
          squash: SQUASH_SHA,
          decisions: [
            {
              decision: "Attempt premature GrantExtraStackReconcile with 0 stack attempts",
              why: "Must be refused when stack-reconciles bound was not reached",
              evidence: [{ kind: "pull-request", id: "723", title: "PR 723" }],
            },
          ],
        },
      },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "escalated" },
          trail: {
            scope: "step",
            absent: [step("$o1", "escalated", "stack-verifying")],
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "EndEscalation",
          reason: "Stopping unmerged outcome after refusal proof.",
        },
      },
      { expect: { states: { $o1: "escalation-closed" } } },
    )
    .build();
}

export function outcomeStackedMergeExtraScenarios(
  cfg: AdmittedGuildConfig,
  currentSpec: TelarSpecV1,
): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "631-story-17-stacked-merge-reconcile-assoc-refusals.scenario.json",
      scenario: assocRefusalsScenario(cfg, currentSpec),
    },
    {
      fileName: "632-story-17-stacked-merge-reconcile-release-asset-refusals.scenario.json",
      scenario: strictReleaseAssetRefusalsScenario(),
    },
    {
      fileName: "633-story-17-stacked-merge-reconcile-bound-exhausted.scenario.json",
      scenario: boundExhaustedScenario(cfg, currentSpec),
    },
    {
      fileName: "634-story-17-stacked-merge-reconcile-grant-refused-unexhausted.scenario.json",
      scenario: grantRefusedUnexhaustedScenario(cfg, currentSpec),
    },
    {
      fileName: "635-story-17-stacked-merge-reconcile-grant-cancel-pending.scenario.json",
      scenario: grantCancelAfterGrantScenario(cfg, currentSpec, "pending"),
    },
    {
      fileName: "636-story-17-stacked-merge-reconcile-grant-cancel-ci-failed.scenario.json",
      scenario: grantCancelAfterGrantScenario(cfg, currentSpec, "failure"),
    },
  ];
}
