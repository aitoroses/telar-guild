import type { TelarSpecV1 } from "telar/spec";
import type { AdmittedGuildConfig } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { READY_BREAK, SMALL_DESIGN, bindChild, bindChildOn } from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { buildStackedBatch4 } from "./outcome-stacked-merge-batch.ts";
import { outcomeStackedMergeExtraScenarios } from "./outcome-stacked-merge-extra-pack.ts";
import {
  BASE_PREDECESSOR,
  BRANCH_TIP,
  CHANGED_TREE,
  FINAL_HEAD,
  INCIDENT_PR_NUMBER,
  INCIDENT_PR_URL,
  POST_MERGE_AUTHORITY,
  PRE_MERGE_AUTHORITY,
  PROJECT,
  RECONCILE_PAYLOAD,
  REPO,
  REVIEWED_HEAD,
  SHARED_TREE,
  SQUASH_SHA,
  checksStubs,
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

const ESCALATION_PAYLOAD = {
  _tag: "LeadEscalation" as const,
  area: "core",
  title: "PR 723 stacked merge stranded at merge-requested",
  doneWhen: "Stacked merge recovery shipped and escalation closed",
  question: "PR 723 merged with a no-content base refresh; wait for stacked-merge recovery.",
};

const sha = (hexDigit: string) => hexDigit.repeat(40);

function graphRefusalsScenario(cfg: AdmittedGuildConfig, currentSpec: TelarSpecV1) {
  return buildStackedBatch4({
    id: "guild/story-17-stacked-merge-reconcile-graph-refusals",
    title:
      "Story 17: wrong PR, open/unmerged PR, swapped parents [P, H], and off-default-branch squash refuse reconciliation",
    cfg,
    currentSpec,
    entries: [
      {
        label: "Wrong PR number refuses reconciliation",
        head: sha("1"),
        prNumber: 723,
        finalHead: sha("2"),
        squash: sha("3"),
        expectOutcome: "refused",
        postMergeNetwork: [
          ...validStackedGraphStubs({
            head: sha("1"),
            prNumber: 723,
            finalHead: sha("2"),
            squash: sha("3"),
            pulls: [
              mergedStackedPrObject({
                number: 724,
                html_url: "https://github.com/acme/core/pull/724",
                head: { sha: sha("2"), repo: { full_name: "acme/core" } },
                merge_commit_sha: sha("3"),
              }),
            ],
          }),
          ...checksStubs(sha("1"), "success"),
          ...checksStubs(sha("2"), "success"),
        ],
      },
      {
        label: "Open or unmerged PR refuses reconciliation",
        head: sha("4"),
        prNumber: 724,
        finalHead: sha("5"),
        squash: sha("6"),
        expectOutcome: "refused",
        postMergeNetwork: [
          ...validStackedGraphStubs({
            head: sha("4"),
            prNumber: 724,
            finalHead: sha("5"),
            squash: sha("6"),
            pulls: [
              mergedStackedPrObject({
                number: 724,
                html_url: "https://github.com/acme/core/pull/724",
                state: "open",
                merged: false,
                merged_at: null,
                head: { sha: sha("5"), repo: { full_name: "acme/core" } },
                merge_commit_sha: sha("6"),
              }),
            ],
            prDetail: mergedStackedPrObject({
              number: 724,
              html_url: "https://github.com/acme/core/pull/724",
              state: "open",
              merged: false,
              merged_at: null,
              head: { sha: sha("5"), repo: { full_name: "acme/core" } },
              merge_commit_sha: sha("6"),
            }),
          }),
          ...checksStubs(sha("4"), "success"),
          ...checksStubs(sha("5"), "success"),
        ],
      },
      {
        label: "Swapped parents [P, H] refuse reconciliation",
        head: sha("7"),
        prNumber: 725,
        finalHead: sha("8"),
        squash: sha("9"),
        expectOutcome: "refused",
        postMergeNetwork: [
          ...validStackedGraphStubs({
            head: sha("7"),
            prNumber: 725,
            finalHead: sha("8"),
            squash: sha("9"),
            commitF: {
              sha: sha("8"),
              commit: { tree: { sha: SHARED_TREE } },
              parents: [{ sha: BASE_PREDECESSOR }, { sha: sha("7") }],
            },
          }),
          ...checksStubs(sha("7"), "success"),
          ...checksStubs(sha("8"), "success"),
        ],
      },
      {
        label: "Squash off configured default branch refuses reconciliation",
        head: sha("a"),
        prNumber: 726,
        finalHead: sha("b"),
        squash: sha("c"),
        expectOutcome: "refused",
        postMergeNetwork: [
          ...validStackedGraphStubs({
            head: sha("a"),
            prNumber: 726,
            finalHead: sha("b"),
            squash: sha("c"),
            compare: {
              status: "diverged",
              ahead_by: 1,
              behind_by: 1,
              base_commit: { sha: sha("c") },
              merge_base_commit: { sha: BASE_PREDECESSOR },
            },
          }),
          ...checksStubs(sha("a"), "success"),
          ...checksStubs(sha("b"), "success"),
        ],
      },
    ],
  });
}

export function buildOutcomeStackedMergeProofScenarios(): readonly NamedScenarioFile[] {
  const cfg = stackedMergeConfig();
  const currentSpec = guildInstallation(cfg);

  const fullGreenPostMerge: readonly NetStub[] = [
    ...validStackedGraphStubs(),
    ...checksStubs(REVIEWED_HEAD, "success"),
    ...checksStubs(FINAL_HEAD, "success"),
    ...checksStubs(SQUASH_SHA, "success"),
    ...releaseStubs(),
  ];

  // 1. Incident replay with open escalation (proofScenarios.0)
  const incident = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-incident",
    title:
      "Story 17: c-000931 replay with open escalation refuses ReconcileStack until escalation closes, then reconciles PR 723 through main CI, release with build artifacts, and closure",
    cfg,
    postMergeNetwork: fullGreenPostMerge,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: ESCALATION_PAYLOAD },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "merge-requested", $esc: "talking" } },
      },
    )
    .adopt(
      { spec: currentSpec },
      {
        expect: {
          states: { $o1: "merge-requested", $esc: "talking" },
          data: {
            $o1: {
              head: REVIEWED_HEAD,
              originalPrNumber: String(INCIDENT_PR_NUMBER),
              originalPrUrl: INCIDENT_PR_URL,
              originalPrHead: REVIEWED_HEAD,
              originalPrDiagnostic: "",
              mainTarget: REVIEWED_HEAD,
              mainAt: "merge-commit",
              mergeMode: "ordinary",
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "merge-requested", $esc: "talking" },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Stacked-merge recovery is installed; proceed." },
      },
      { expect: { states: { $esc: "closed", $o1: "merge-requested" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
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
              step("$o1", "merge-requested", "stack-verifying"),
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

  // 2. Refusals: prefix SHA + changed tree + graph failure precedence over red CI (proofScenarios.1)
  const refusalChangedTree = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-refusals",
    title:
      "Story 17: prefix SHA and changed content tree refuse reconciliation with graph failure taking precedence over red CI",
    cfg,
    postMergeNetwork: [
      ...validStackedGraphStubs({
        commitS: {
          sha: SQUASH_SHA,
          commit: { tree: { sha: CHANGED_TREE } },
          parents: [{ sha: BASE_PREDECESSOR }],
        },
      }),
      ...checksStubs(REVIEWED_HEAD, "success"),
      ...checksStubs(FINAL_HEAD.slice(0, 7), "success"),
      ...checksStubs(FINAL_HEAD, "failure"),
    ],
  })
    .adopt(
      { spec: currentSpec },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: { $o1: { originalPrNumber: "723" } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD(FINAL_HEAD.slice(0, 7)) },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: { $o1: { stackFinalHead: "", stackSquash: "", mergeMode: "ordinary" } },
          trail: {
            scope: "step",
            contains: [
              step("$o1", "merge-requested", "stack-verifying"),
              step("$o1", "stack-verifying", "merge-requested"),
              { kind: "check-observed", check: "github.merged", ok: false },
            ],
            absent: [step("$o1", "stack-verifying", "main-checking")],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: { $o1: { stackFinalHead: "", stackSquash: "", mergeMode: "ordinary" } },
          trail: {
            scope: "step",
            contains: [
              step("$o1", "merge-requested", "stack-verifying"),
              step("$o1", "stack-verifying", "merge-requested"),
              { kind: "check-observed", check: "github.merged", ok: false },
            ],
            absent: [
              step("$o1", "stack-verifying", "main-checking"),
              step("$o1", "stack-verifying", "stack-ci-failed"),
            ],
          },
        },
      },
    )
    .build();

  const graphRefusals = graphRefusalsScenario(cfg, currentSpec);

  // 3. CI legs: pending head CI + CancelReconcileStack; red final-head CI -> stack-ci-failed -> RetryCi/LoopEscalation/GrantExtraCiRetry; red squash CI -> main-failed
  const ciPendingCancel = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-ci-pending-cancel",
    title:
      "Story 17: pending final-head CI holds stack-verifying and CancelReconcileStack returns cleanly to merge-requested",
    cfg,
    postMergeNetwork: [
      ...validStackedGraphStubs(),
      ...checksStubs(REVIEWED_HEAD, "success"),
      ...checksStubs(FINAL_HEAD, "pending"),
    ],
  })
    .adopt({ spec: currentSpec }, { expect: { states: { $o1: "merge-requested" } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      {
        expect: {
          states: { $o1: "stack-verifying" },
          trail: { scope: "step", absent: [step("$o1", "stack-verifying", "main-checking")] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "CancelReconcileStack",
          reason: "Mistaken candidate request",
          decisions: [],
        },
      },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: { $o1: { stackRequest: "", stackFinalHead: "", stackSquash: "" } },
        },
      },
    )
    .build();

  const ciFailedBoundEscalates = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-ci-failed-retry-bound",
    title:
      "Story 17: red final-head CI enters stack-ci-failed, shares ci-retries bound (3), escalates via LoopEscalation, and GrantExtraCiRetry returns to stack-verifying never to building",
    cfg,
    postMergeNetwork: [
      ...validStackedGraphStubs(),
      ...checksStubs(REVIEWED_HEAD, "success", "2026-12-14T16:40:00Z"),
      ...checksStubs(FINAL_HEAD, "failure", "2026-12-14T16:59:00Z"),
    ],
  })
    .adopt({ spec: currentSpec }, { expect: { states: { $o1: "merge-requested" } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      { expect: { states: { $o1: "stack-ci-failed" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-12-14T16:45:00Z" } },
      { expect: { states: { $o1: "stack-ci-failed" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-12-14T16:46:00Z" } },
      { expect: { states: { $o1: "stack-ci-failed" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-12-14T16:47:00Z" } },
      { expect: { states: { $o1: "stack-ci-failed" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-12-14T16:48:00Z" } },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "stack-ci-failed" },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Stacked head CI retries exhausted" },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "stack-ci-failed" } },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Grant one extra CI retry" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraCiRetry", after: "2026-12-14T17:00:00Z" },
      },
      {
        expect: {
          states: { $o1: "stack-verifying" },
          trail: {
            scope: "step",
            contains: [step("$o1", "ci-retry-granted", "stack-verifying")],
            absent: [step("$o1", "escalated", "reopen-granted")],
          },
        },
      },
    )
    .build();

  const mainCiFailed = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-main-ci-failed",
    title:
      "Story 17: red main CI on the verified squash enters main-failed and never reaches release-waiting",
    cfg,
    postMergeNetwork: [
      ...validStackedGraphStubs(),
      ...checksStubs(REVIEWED_HEAD, "success"),
      ...checksStubs(FINAL_HEAD, "success"),
      ...checksStubs(SQUASH_SHA, "failure"),
    ],
  })
    .adopt({ spec: currentSpec }, { expect: { states: { $o1: "merge-requested" } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      {
        expect: {
          states: { $o1: "main-failed" },
          data: {
            $o1: { mainTarget: SQUASH_SHA, mainAt: "head", mergeMode: "stacked", ciAfter: "" },
          },
          trail: {
            scope: "step",
            contains: [
              step("$o1", "stack-verifying", "main-checking"),
              step("$o1", "main-checking", "main-failed"),
            ],
            absent: [step("$o1", "main-checking", "release-waiting")],
          },
        },
      },
    )
    .build();

  // 4. Release waiting: zero-code shortcut disabled, empty assets stay waiting, rate limit uses RetryRelease (proofScenarios.2)
  const releaseEmptyWaits = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-release",
    title:
      "Story 17: reconciled stacked merge disables zero-code shortcut and stays release-waiting while release assets are empty",
    cfg,
    prodChangedLines: 0,
    postMergeNetwork: [
      ...validStackedGraphStubs(),
      ...checksStubs(REVIEWED_HEAD, "success"),
      ...checksStubs(FINAL_HEAD, "success"),
      ...checksStubs(SQUASH_SHA, "success"),
      ...releaseStubs({ assets: [] }),
    ],
  })
    .adopt({ spec: currentSpec }, { expect: { states: { $o1: "merge-requested" } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      {
        expect: {
          states: { $o1: "release-waiting" },
          trail: {
            scope: "step",
            contains: [step("$o1", "main-checking", "release-waiting")],
            absent: [
              step("$o1", "main-checking", "released"),
              step("$o1", "release-waiting", "released"),
            ],
          },
        },
      },
    )
    .build();

  const releaseRateLimitRetry = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-reconcile-release-rate-limit",
    title:
      "Story 17: rate limit on reconciled release.published enters release-blocked and keeps bounded RetryRelease plus LoopEscalation",
    cfg,
    postMergeNetwork: [
      ...validStackedGraphStubs(),
      ...checksStubs(REVIEWED_HEAD, "success"),
      ...checksStubs(FINAL_HEAD, "success"),
      ...checksStubs(SQUASH_SHA, "success"),
      ...releaseStubs({
        latestStatus: 403,
        latestBody: { message: "API rate limit exceeded" },
      }),
    ],
  })
    .adopt({ spec: currentSpec }, { expect: { states: { $o1: "merge-requested" } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      { expect: { states: { $o1: "release-blocked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      { expect: { states: { $o1: "release-blocked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      { expect: { states: { $o1: "release-blocked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      { expect: { states: { $o1: "release-blocked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "release-blocked" },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Release rate limit retries exhausted" },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "release-blocked" } },
        },
      },
    )
    .build();

  // 5. Default exact-head merge without ReconcileStack (proofScenarios.3)
  const exactHeadDefault = storyScenario({
    id: scenarioId("guild/story-17-stacked-merge-exact-head-default"),
    title:
      "Story 17: without ReconcileStack, exact-head merges through guild/observe/github-merged/1 keep default behavior",
    stories: [storyId("story-17"), storyId("story-18")],
    origin: { kind: "plugin-config", config: cfg, spec: currentSpec },
  })
    .world({
      clockStart: "2026-12-14T16:00:00Z",
      network: [
        ghStub(
          `/repos/acme/core/commits/${REVIEWED_HEAD}/pulls?per_page=100&page=1`,
          [
            mergedStackedPrObject({
              head: { sha: REVIEWED_HEAD, repo: { full_name: "acme/core" } },
            }),
          ],
          200,
          POST_MERGE_AUTHORITY,
        ),
        ghStub(
          `/repos/acme/core/commits/${REVIEWED_HEAD}/pulls`,
          [
            mergedStackedPrObject({
              head: { sha: REVIEWED_HEAD, repo: { full_name: "acme/core" } },
            }),
          ],
          200,
          POST_MERGE_AUTHORITY,
        ),
        ghStub(`/repos/acme/core/pulls/${String(INCIDENT_PR_NUMBER)}/files?per_page=100&page=1`, [
          { filename: "src/reconcile.ts", additions: 50, deletions: 5, changes: 55 },
        ]),
        ghStub(
          `/repos/acme/core/contents/.gitattributes?ref=${REVIEWED_HEAD}`,
          { message: "Not Found" },
          404,
        ),
        ...checksStubs(REVIEWED_HEAD, "success"),
        ...checksStubs(SQUASH_SHA, "success"),
        ...releaseStubs(),
      ],
    })
    .open("$o1", {
      protocol: "outcome",
      scope: PROJECT,
      data: {
        project: PROJECT,
        title: "Ordinary exact-head merge",
        doneWhen: "Merged and released",
        subtraction: "None",
      },
    })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer({ case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Built",
          repo: REPO,
          head: REVIEWED_HEAD,
          prodChangedLines: 50,
          totalChangedLines: 50,
          removedLines: 5,
          realStartCheck: { command: "just check", result: "passed" },
          decisions: [],
        },
      },
      { bind: { $r1: bindChild("reading", "reviewer") } },
    )
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r1" })
    .answer({ case: "$r1", seat: "$rev1", payload: READY_BREAK })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "closed" },
          data: { $o1: { head: REVIEWED_HEAD, mergeMode: "ordinary", mainAt: "merge-commit" } },
          trail: {
            scope: "all",
            contains: [
              step("$o1", "merge-requested", "main-checking"),
              step("$o1", "main-checking", "release-waiting"),
              step("$o1", "release-waiting", "released"),
              step("$o1", "released", "closed"),
            ],
            absent: [step("$o1", "merge-requested", "stack-verifying")],
          },
        },
      },
    )
    .build();

  // 6. Upgrade survival with open escalation, c-000979 single wait, c-000715 dual prerequisite, and missing-provenance diagnostic (proofScenarios.4)
  const upgradeSurvival = driveLegacyToMergeRequested({
    id: "guild/story-17-stacked-merge-upgrade-survival",
    title:
      "Story 17: upgrade with open escalation preserves case identity, waits (single and dual prerequisite) across adoption and escalation close, unblocks only on true settlement, and records diagnostic for missing provenance without pinning",
    cfg,
    extraPreMergeNetwork: [
      ghStub(
        `/repos/acme/core/commits/${BRANCH_TIP}/pulls?per_page=100&page=1`,
        [],
        200,
        PRE_MERGE_AUTHORITY,
      ),
      ghStub(`/repos/acme/core/commits/${BRANCH_TIP}/pulls`, [], 200, PRE_MERGE_AUTHORITY),
      ...checksStubs(BRANCH_TIP, "success", "2026-12-14T16:15:00Z", PRE_MERGE_AUTHORITY),
    ],
    postMergeNetwork: [
      ...fullGreenPostMerge,
      ghStub(`/repos/acme/core/commits/${BRANCH_TIP}/pulls?per_page=100&page=1`, []),
      ghStub(`/repos/acme/core/commits/${BRANCH_TIP}/pulls`, []),
    ],
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: ESCALATION_PAYLOAD },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "merge-requested", $esc: "talking" } },
      },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Second prerequisite outcome",
          doneWhen: "Closed",
          subtraction: "None",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .open(
      "$dep1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Dependent follow-up (c-000979 shape)",
          doneWhen: "Starts only after $o1 settles",
          subtraction: "None",
        },
      },
      { expect: { states: { $dep1: "designing" } } },
    )
    .open(
      "$dep2",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Dual prerequisite follow-up (c-000715 shape)",
          doneWhen: "Starts only after both $o1 and $o2 settle",
          subtraction: "None",
        },
      },
      { expect: { states: { $dep2: "designing" } } },
    )
    .wait(
      {
        case: "$dep1",
        seat: "$architect",
        targets: [{ kind: "case", case: "$o1" }],
        reason: "Follow-up depends on stacked merge outcome closing",
      },
      { expect: { states: { $dep1: "designing" } } },
    )
    .wait(
      {
        case: "$dep2",
        seat: "$architect",
        targets: [
          { kind: "case", case: "$o1" },
          { kind: "case", case: "$o2" },
        ],
        reason: "Dual prerequisite waits on both outcomes",
      },
      { expect: { states: { $dep2: "designing" } } },
    )
    .open(
      "$oMissing",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Legacy outcome without PR provenance",
          doneWhen: "Does not pin on upgrade",
          subtraction: "None",
        },
      },
      { expect: { states: { $oMissing: "designing" } } },
    )
    .bindSeat("$builderMissing", { binding: "case", role: "builder", case: "$oMissing" })
    .answer({ case: "$oMissing", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$oMissing", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      {
        case: "$oMissing",
        seat: "$builderMissing",
        payload: {
          _tag: "Built",
          repo: REPO,
          head: BRANCH_TIP,
          prodChangedLines: 10,
          totalChangedLines: 10,
          removedLines: 1,
          realStartCheck: { command: "just check", result: "passed" },
          decisions: [],
        },
      },
      { bind: { $rMissing: bindChildOn("$oMissing", "reading", "reviewer") } },
    )
    .bindSeat("$revMissing", { binding: "case", role: "reviewer", case: "$rMissing" })
    .answer({ case: "$rMissing", seat: "$revMissing", payload: READY_BREAK })
    .answer({ case: "$oMissing", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer(
      { case: "$oMissing", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $oMissing: "merge-requested" } } },
    )
    .adopt(
      { spec: currentSpec },
      {
        expect: {
          states: {
            $o1: "merge-requested",
            $esc: "talking",
            $dep1: "designing",
            $dep2: "designing",
            $oMissing: "merge-requested",
          },
          data: {
            $o1: { originalPrNumber: "723", head: REVIEWED_HEAD },
            $oMissing: {
              originalPrNumber: "none",
              originalPrDiagnostic:
                "no successful result.diff or result.prod-size PR evidence in current round before Merge",
            },
          },
          trail: {
            scope: "step",
            absent: [
              { kind: "case-wait-cleared", case: "$dep1" },
              { kind: "case-wait-cleared", case: "$dep2" },
            ],
          },
        },
      },
    )
    .answer(
      { case: "$oMissing", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      { expect: { result: { ok: false }, states: { $oMissing: "merge-requested" } } },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Escalation closed before reconciliation" },
      },
      {
        expect: {
          states: { $esc: "closed", $o1: "merge-requested" },
          trail: {
            scope: "step",
            absent: [
              { kind: "case-wait-cleared", case: "$dep1" },
              { kind: "case-wait-cleared", case: "$dep2" },
            ],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD() },
      {
        expect: {
          states: { $o1: "closed", $dep1: "designing", $dep2: "designing" },
          trail: {
            scope: "step",
            contains: [{ kind: "case-wait-cleared", case: "$dep1" }],
            absent: [{ kind: "case-wait-cleared", case: "$dep2" }],
          },
        },
      },
    )
    .withdraw(
      { case: "$o2", seat: "$cos", reason: "Second prerequisite settled" },
      {
        expect: {
          trail: {
            scope: "step",
            contains: [{ kind: "case-wait-cleared", case: "$dep2" }],
          },
        },
      },
    )
    .build();

  return [
    { fileName: "617-story-17-stacked-merge-reconcile-incident.scenario.json", scenario: incident },
    {
      fileName: "618-story-17-stacked-merge-reconcile-refusals.scenario.json",
      scenario: refusalChangedTree,
    },
    {
      fileName: "619-story-17-stacked-merge-reconcile-graph-refusals.scenario.json",
      scenario: graphRefusals,
    },
    {
      fileName: "624-story-17-stacked-merge-reconcile-ci-pending-cancel.scenario.json",
      scenario: ciPendingCancel,
    },
    {
      fileName: "625-story-17-stacked-merge-reconcile-ci-failed-retry-bound.scenario.json",
      scenario: ciFailedBoundEscalates,
    },
    {
      fileName: "626-story-17-stacked-merge-reconcile-main-ci-failed.scenario.json",
      scenario: mainCiFailed,
    },
    {
      fileName: "627-story-17-stacked-merge-reconcile-release.scenario.json",
      scenario: releaseEmptyWaits,
    },
    {
      fileName: "628-story-17-stacked-merge-reconcile-release-rate-limit.scenario.json",
      scenario: releaseRateLimitRetry,
    },
    {
      fileName: "629-story-17-stacked-merge-exact-head-default.scenario.json",
      scenario: exactHeadDefault,
    },
    {
      fileName: "630-story-17-stacked-merge-upgrade-survival.scenario.json",
      scenario: upgradeSurvival,
    },
    ...outcomeStackedMergeExtraScenarios(cfg, currentSpec),
  ];
}
