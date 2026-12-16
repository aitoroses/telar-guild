import {
  answer,
  anyOf,
  authorize,
  bound,
  boundReached,
  cause,
  checkFailed,
  fromAnswer,
  guide,
  literal,
  set,
  step,
  withGuide,
  type Effect,
  type FieldRef,
  type Guide,
  type Need,
  type Step,
  type VariantsOf,
} from "telar/spec";
import type { OutcomeChecks } from "./outcome-checks.ts";
import { escalationResolutionAnswer, leadAnswer, type outcomeFields } from "./outcome-contracts.ts";
import { chiefOfStaff, lead, merge } from "./roles.ts";
import { outcomeCompare } from "./sizing.ts";

type OutcomeFieldTable = ReturnType<typeof outcomeFields>;

export function clearAllStackStateEffects(data: OutcomeFieldTable): readonly Effect[] {
  return [
    set(data.originalPrNumber, literal("none")),
    set(data.originalPrUrl, literal("none")),
    set(data.originalPrHead, literal("none")),
    set(data.originalPrFact, literal("none")),
    set(data.originalPrRound, literal("none")),
    set(data.originalPrDiagnostic, literal("")),
    set(data.stackRequest, literal("")),
    set(data.stackFinalHead, literal("")),
    set(data.stackSquash, literal("")),
    set(data.mainAt, literal("merge-commit")),
    set(data.mergeMode, literal("ordinary")),
  ];
}

type StackStepState =
  | "merge-requested"
  | "stack-verifying"
  | "stack-ci-failed"
  | "stack-cancelling"
  | "main-checking"
  | "escalated";

type ReleaseStepState = "release-waiting" | "release-blocked" | "released" | "escalated";

type EscalateFromFn<S extends string> = (
  from: S,
  opts?: { readonly guide?: Guide; readonly optional?: true },
) => Step<string, S, S>;

interface StackReconcileStepsInput {
  readonly data: OutcomeFieldTable;
  readonly ciGreen: OutcomeChecks["ciGreen"];
  readonly githubMerged: OutcomeChecks["githubMerged"];
  readonly readingApproved: Need;
  readonly noOpenEscalation: Need;
  readonly githubRepo: readonly Need[];
  readonly ciEnabledRepo: readonly Need[];
  readonly releaseEnabledRepo: readonly Need[];
  readonly decided: Effect;
  readonly escalateReopens: Effect;
  readonly escalateFrom: EscalateFromFn<"stack-verifying" | "stack-ci-failed">;
}

interface ReleaseGateStepsInput {
  readonly data: OutcomeFieldTable;
  readonly releasePublished: OutcomeChecks["releasePublished"];
  readonly releaseNotApplicableRepos: readonly string[];
  readonly repoCheckNeed: (
    repo: FieldRef<"repo", string | undefined>,
    checkNeed: Need,
    naRepos: readonly string[],
  ) => Need;
  readonly ordinaryMerge: Need;
  readonly stackedMerge: Need;
  readonly releaseEnabledRepo: readonly Need[];
  readonly noOpenEscalation: Need;
  readonly decided: Effect;
  readonly escalateReopens: Effect;
  readonly escalateFrom: EscalateFromFn<"release-waiting" | "release-blocked">;
}

export function releaseGateSteps(
  input: ReleaseGateStepsInput,
): readonly Step<string, ReleaseStepState, ReleaseStepState>[] {
  const { data, releasePublished } = input;
  const ordinaryRelease = releasePublished({
    repo: data.repo,
    head: data.head,
    attempt: data.releaseAttempt,
  });
  const stackedRelease = releasePublished({
    repo: data.repo,
    head: data.head,
    attempt: data.releaseAttempt,
    squash: data.mainTarget,
  });
  const releasedNeed = input.repoCheckNeed(
    data.repo,
    ordinaryRelease,
    input.releaseNotApplicableRepos,
  );
  return [
    step("released", {
      from: "release-waiting",
      to: "released",
      needs: [input.ordinaryMerge, releasedNeed],
    }),
    step("released-stacked", {
      from: "release-waiting",
      to: "released",
      needs: [input.stackedMerge, stackedRelease],
    }),
    step("release-check-failed", {
      from: "release-waiting",
      to: "release-blocked",
      needs: [input.ordinaryMerge, checkFailed(ordinaryRelease), ...input.releaseEnabledRepo],
    }),
    step("release-check-failed-stacked", {
      from: "release-waiting",
      to: "release-blocked",
      needs: [input.stackedMerge, checkFailed(stackedRelease), ...input.releaseEnabledRepo],
    }),
    step("stop-release-waiting", {
      from: "release-waiting",
      to: "escalated",
      optional: true,
      needs: [leadAnswers("Stop"), input.noOpenEscalation],
      then: [set(data.escalatedFrom, literal("release-waiting")), input.escalateReopens],
      guide: guide`While release-waiting waits on an outside service that cannot complete, answer Stop with a question for the chief of staff to escalate the outcome.`,
    }),
    input.escalateFrom("release-waiting", { optional: true }),
    step("retry-release", {
      from: "release-blocked",
      to: "release-waiting",
      needs: [leadAnswers("RetryRelease"), input.noOpenEscalation],
      then: [set(data.releaseAttempt, cause.fact), input.decided],
      bound: bound("release-retries", { max: 3, onLimit: lead }),
      guide: guide`When release.published failed because GitHub auth or a rate limit blocked the observer (check telar case links for observer-error), restore access or wait for the rate limit to reset and answer RetryRelease to observe the release gate again without bypassing it.`,
    }),
    step("release-blocked-loop-escalation", {
      from: "release-blocked",
      to: "escalated",
      needs: [leadAnswers("LoopEscalation"), boundReached("retry-release"), input.noOpenEscalation],
      then: [set(data.escalatedFrom, literal("release-blocked")), input.escalateReopens],
      guide: guide`When the release-retries bound is reached and GitHub still refuses release.published, use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with EndEscalation.`,
    }),
    step("stop-release-blocked", {
      from: "release-blocked",
      to: "escalated",
      needs: [leadAnswers("Stop"), input.noOpenEscalation],
      then: [set(data.escalatedFrom, literal("release-blocked")), input.escalateReopens],
      guide: guide`Stop an outcome whose release gate GitHub keeps refusing and escalate to the chief of staff.`,
    }),
    input.escalateFrom("release-blocked", {
      guide: guide`When the release-retries bound is reached and no further retry is possible, use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly.`,
    }),
  ];
}

const leadAnswers = (variant: VariantsOf<typeof leadAnswer>) => answer(lead, leadAnswer, [variant]);
const escalationAnswered = (variant: VariantsOf<typeof escalationResolutionAnswer>) =>
  answer(chiefOfStaff, escalationResolutionAnswer, [variant]);
const nonEmptyPrField = (field: FieldRef<string, string>) =>
  outcomeCompare.string({ left: field, op: "ne", right: "none" });
const STACK_RECONCILE_RETURNS = bound("stack-reconcile-returns", {
  max: 10,
  onLimit: chiefOfStaff,
});
const STACK_RECONCILE_GRANT_RETURNS = bound("stack-reconcile-grant-returns", {
  max: 2,
  onLimit: chiefOfStaff,
});

function grantExtraStackReconcileStep(
  input: StackReconcileStepsInput,
): Step<string, StackStepState, StackStepState> {
  const { data } = input;
  const { string: compareString } = outcomeCompare;
  return step("grant-extra-stack-reconcile", {
    from: "escalated",
    to: "stack-verifying",
    needs: [
      escalationAnswered("GrantExtraStackReconcile"),
      compareString({ left: data.escalatedFrom, op: "eq", right: "merge-requested" }),
      boundReached("stack-rejected"),
      compareString({ left: data.resultKind, op: "eq", right: "built" }),
      nonEmptyPrField(data.originalPrNumber),
      nonEmptyPrField(data.originalPrUrl),
      nonEmptyPrField(data.originalPrHead),
      nonEmptyPrField(data.originalPrFact),
      compareString({ left: data.originalPrRound, op: "eq", right: data.round }),
      input.readingApproved,
      withGuide(
        compareString({ left: data.extraStackReconcileUsed, op: "eq", right: "none" }),
        guide`One extra stack reconciliation per outcome. Prior grant: ${data.extraStackReconcileUsed}.`,
      ),
      input.noOpenEscalation,
      ...input.githubRepo,
      ...input.ciEnabledRepo,
      ...input.releaseEnabledRepo,
    ],
    then: [
      set(data.stackRequest, cause.fact),
      set(data.stackFinalHead, fromAnswer("finalHead")),
      set(data.stackSquash, fromAnswer("squash")),
      set(data.ciAfter, literal("")),
      set(data.extraStackReconcileUsed, cause.fact),
      input.decided,
    ],
    bound: bound("extra-stack-reconciles", { max: 2, onLimit: chiefOfStaff }),
    guide: guide`Only when escalatedFrom is "merge-requested", the stack-reconciles bound was reached, and extraStackReconcileUsed is "none" (one-shot). Resume verified stacked-merge reconciliation directly into stack-verifying on the same outcome without bypassing any graph, CI, or release check.`,
  });
}

type StackedMergedNeed = ReturnType<OutcomeChecks["githubMerged"]>;
type StackCiNeed = ReturnType<OutcomeChecks["ciGreen"]>;

function stackVerifiedSteps(
  data: OutcomeFieldTable,
  needs: readonly [StackedMergedNeed, StackCiNeed, StackCiNeed],
): readonly Step<string, StackStepState, StackStepState>[] {
  const { string: compareString } = outcomeCompare;
  const thenEffects = [
    set(data.mainTarget, data.stackSquash),
    set(data.mainAt, literal("head")),
    set(data.mergeMode, literal("stacked")),
    set(data.ciAfter, literal("")),
  ];
  return [
    step("stack-verified", {
      from: "stack-verifying",
      to: "main-checking",
      needs: [
        ...needs,
        compareString({ left: data.extraStackReconcileUsed, op: "eq", right: "none" }),
      ],
      then: thenEffects,
      bound: STACK_RECONCILE_RETURNS,
    }),
    step("stack-verified-after-grant", {
      from: "stack-verifying",
      to: "main-checking",
      needs: [
        ...needs,
        compareString({ left: data.extraStackReconcileUsed, op: "ne", right: "none" }),
      ],
      then: thenEffects,
    }),
  ];
}

function stackRejectionSteps(
  data: OutcomeFieldTable,
  stackedMergedNeed: StackedMergedNeed,
  clearCandidate: readonly Effect[],
): readonly Step<string, StackStepState, StackStepState>[] {
  const { string: compareString } = outcomeCompare;
  return [
    step("stack-rejected", {
      from: "stack-verifying",
      to: "merge-requested",
      needs: [
        checkFailed(stackedMergedNeed),
        compareString({ left: data.extraStackReconcileUsed, op: "eq", right: "none" }),
      ],
      then: [...clearCandidate],
      bound: STACK_RECONCILE_RETURNS,
    }),
    step("stack-rejected-after-grant", {
      from: "stack-verifying",
      to: "merge-requested",
      needs: [
        checkFailed(stackedMergedNeed),
        compareString({ left: data.extraStackReconcileUsed, op: "ne", right: "none" }),
      ],
      then: [...clearCandidate],
      bound: STACK_RECONCILE_GRANT_RETURNS,
    }),
  ];
}

function stackCancelReturnSteps(
  data: OutcomeFieldTable,
): readonly Step<string, StackStepState, StackStepState>[] {
  const { string: compareString } = outcomeCompare;
  return [
    step("stack-cancelled", {
      from: "stack-cancelling",
      to: "merge-requested",
      needs: [compareString({ left: data.extraStackReconcileUsed, op: "eq", right: "none" })],
      bound: STACK_RECONCILE_RETURNS,
    }),
    step("stack-cancelled-after-grant", {
      from: "stack-cancelling",
      to: "merge-requested",
      needs: [compareString({ left: data.extraStackReconcileUsed, op: "ne", right: "none" })],
      bound: STACK_RECONCILE_GRANT_RETURNS,
    }),
  ];
}

function clearStackCandidateEffects(data: OutcomeFieldTable): readonly Effect[] {
  return [
    set(data.stackRequest, literal("")),
    set(data.stackFinalHead, literal("")),
    set(data.stackSquash, literal("")),
    set(data.ciAfter, literal("")),
  ];
}

function stackCiFailedSteps(
  input: StackReconcileStepsInput,
): readonly Step<string, StackStepState, StackStepState>[] {
  const { data } = input;
  const clearCandidate = clearStackCandidateEffects(data);
  return [
    step("retry-stack-ci", {
      from: "stack-ci-failed",
      to: "stack-verifying",
      needs: [leadAnswers("RetryCi"), input.noOpenEscalation],
      then: [set(data.ciAfter, fromAnswer("after"))],
      bound: bound("ci-retries", { max: 3, onLimit: lead }),
      guide: guide`Required CI failed on the reviewed or final stacked head. Capture a UTC ISO-8601 timestamp right before rerunning the failed runs, then answer RetryCi with that timestamp in after to re-verify on the same tuple.`,
    }),
    step("cancel-stack-ci-failed", {
      from: "stack-ci-failed",
      to: "stack-cancelling",
      needs: [leadAnswers("CancelReconcileStack"), input.noOpenEscalation],
      then: [...clearCandidate, input.decided],
      guide: guide`Cancel the failed stacked-merge reconciliation request back to merge-requested, clearing the candidate SHAs while keeping the audit trail.`,
    }),
    step("stack-ci-loop-escalation", {
      from: "stack-ci-failed",
      to: "escalated",
      needs: [
        leadAnswers("LoopEscalation"),
        boundReached("retry-stack-ci"),
        input.noOpenEscalation,
      ],
      then: [set(data.escalatedFrom, literal("stack-ci-failed")), input.escalateReopens],
      guide: guide`When the shared CI retry bound is reached in stack-ci-failed, use LoopEscalation so the chief of staff can resolve the outcome with GrantExtraCiRetry or EndEscalation.`,
    }),
    step("stop-stack-ci-failed", {
      from: "stack-ci-failed",
      to: "escalated",
      needs: [leadAnswers("Stop"), input.noOpenEscalation],
      then: [set(data.escalatedFrom, literal("stack-ci-failed")), input.escalateReopens],
      guide: guide`Stop a stacked reconciliation whose required head CI cannot finish and escalate to the chief of staff.`,
    }),
    input.escalateFrom("stack-ci-failed", {
      guide: guide`When the shared CI retry bound is reached in stack-ci-failed, use LoopEscalation so the chief of staff can resolve the outcome directly with GrantExtraCiRetry or EndEscalation.`,
    }),
  ];
}

export function stackReconcileSteps(
  input: StackReconcileStepsInput,
): readonly Step<string, StackStepState, StackStepState>[] {
  const { data, ciGreen, githubMerged } = input;
  const { string: compareString } = outcomeCompare;
  const stackedMergedNeed = githubMerged({
    repo: data.repo,
    head: data.head,
    reconcilePrNumber: data.originalPrNumber,
    reconcilePrUrl: data.originalPrUrl,
    reconcilePrHead: data.originalPrHead,
    reconcilePrFact: data.originalPrFact,
    reconcileRound: data.originalPrRound,
    reconcileRequest: data.stackRequest,
    reconcileFinalHead: data.stackFinalHead,
    reconcileSquash: data.stackSquash,
  });
  const reviewedCi = ciGreen({
    repo: data.repo,
    head: data.head,
    after: data.ciAfter,
    at: literal("head"),
  });
  const finalCi = ciGreen({
    repo: data.repo,
    head: data.stackFinalHead,
    after: data.ciAfter,
    at: literal("head"),
  });
  const clearCandidate = clearStackCandidateEffects(data);

  return [
    step("reconcile-stack", {
      from: "merge-requested",
      to: "stack-verifying",
      optional: true,
      needs: [
        leadAnswers("ReconcileStack"),
        compareString({ left: data.resultKind, op: "eq", right: "built" }),
        nonEmptyPrField(data.originalPrNumber),
        nonEmptyPrField(data.originalPrUrl),
        nonEmptyPrField(data.originalPrHead),
        nonEmptyPrField(data.originalPrFact),
        compareString({ left: data.originalPrRound, op: "eq", right: data.round }),
        input.readingApproved,
        authorize(merge),
        input.noOpenEscalation,
        ...input.githubRepo,
        ...input.ciEnabledRepo,
        ...input.releaseEnabledRepo,
      ],
      then: [
        set(data.stackRequest, cause.fact),
        set(data.stackFinalHead, fromAnswer("finalHead")),
        set(data.stackSquash, fromAnswer("squash")),
        set(data.ciAfter, literal("")),
        input.decided,
      ],
      bound: bound("stack-reconciles", { max: 10, onLimit: lead }),
      guide: guide`Only for an upgraded merge-requested Built outcome with a bound original PR and no open escalation, when a no-content base refresh merged the PR on GitHub. Supply full 40-hex finalHead and squash SHAs and a decision; GitHub graph and CI verification run in stack-verifying.`,
    }),
    ...stackVerifiedSteps(data, [stackedMergedNeed, reviewedCi, finalCi]),
    ...stackRejectionSteps(data, stackedMergedNeed, clearCandidate),
    step("stack-ci-failed", {
      from: "stack-verifying",
      to: "stack-ci-failed",
      needs: [stackedMergedNeed, anyOf(checkFailed(reviewedCi), checkFailed(finalCi))],
    }),
    step("cancel-reconcile-stack", {
      from: "stack-verifying",
      to: "stack-cancelling",
      optional: true,
      needs: [leadAnswers("CancelReconcileStack"), input.noOpenEscalation],
      then: [...clearCandidate, input.decided],
      guide: guide`Cancel a pending stacked-merge reconciliation request back to merge-requested, clearing the candidate SHAs while keeping the audit trail.`,
    }),
    ...stackCancelReturnSteps(data),
    input.escalateFrom("stack-verifying", { optional: true }),
    grantExtraStackReconcileStep(input),
    ...stackCiFailedSteps(input),
  ];
}
