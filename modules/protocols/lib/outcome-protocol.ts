// oxfmt-ignore
import {
  answer, anyChildEndedIn, anyOf, append, authorize, bound, boundReached, casesEnded, cause, checkFailed, contract, t,
  childrenEnded, childrenEndedIn, currentCase, emit, fromAnswer, guide, literal, openChild, protocol, protocolRef, set,
  slot, step, withGuide, type AnyProtocol, type ArgInput, type Effect, type FieldRef, type Guide, type Need, type VariantsOf,
} from "telar/spec";
// oxfmt-ignore
import {
  designAnswer, escalationResolutionAnswer, extendDelivery, leadAnswer, outcomeChecks, outcomeFields,
  outcomeResultAnswer, proofAnswer, type OutcomeConfigProjection,
} from "./outcome-contracts.ts";
// oxfmt-ignore
import {
  acceptRegression, architect, builder, chiefOfStaff, decideAsUser, go, lead, merge, reviewer,
  user, verifier,
} from "./roles.ts";
import { AttemptStoppedMessageKind } from "../../messages/index.ts";
import { githubCloseOutcomePrs } from "../../world/index.ts";
import { consultRef, consultSteps } from "./consult.ts";
import type { GatePromotion } from "./checks.ts";
import { ESCALATION_PROTOCOL_NAME } from "./conversation.ts";
import { DECISIONS_SECTION, recordDecisions } from "./decisions.ts";
import {
  clearAllStackStateEffects,
  releaseGateSteps,
  stackReconcileSteps,
} from "./outcome-stack-steps.ts";
import { openJudgment, outcomeCompare, outcomeJudgments } from "./sizing.ts";
import type { Turn } from "./turns.ts";
import { outcomeUpcaster } from "./upcasters.ts";

interface OutcomeProtocolOptions {
  readonly allowSuspension?: boolean;
  readonly defaultMaxExchanges: number;
  readonly projectMaxExchanges: Readonly<Record<string, number>>;
  readonly projection: OutcomeConfigProjection;
  readonly promotedChecks?: Readonly<Record<string, GatePromotion>>;
}

// AlreadyMet built nothing, so it swaps a previous round's check for one that says so.
export const NO_REAL_START_CHECK = {
  command: "none",
  result:
    "Not applicable: the order was already met, so nothing was built to run from the real start.",
} as const;
const leadAnswers = (variant: VariantsOf<typeof leadAnswer>) => answer(lead, leadAnswer, [variant]);
const escalationAnswered = (variant: VariantsOf<typeof escalationResolutionAnswer>) =>
  answer(chiefOfStaff, escalationResolutionAnswer, [variant]);

// oxfmt-ignore
const OUTCOME_STATES = [
  "ordered", "closed", "designing", "shaped", "going", "reopening", "proving", "building", "consulting", "submitted", "reading", "accepted", "merging", "ci-failed", "merge-requested",
  "stack-verifying", "stack-ci-failed", "stack-cancelling", "main-checking", "main-failed", "release-waiting", "release-blocked", "released", "seen-checking", "seen-judging", "seen-waiting", "seen", "closing",
  "escalated", "reopen-granted", "ci-retry-granted", "escalation-closed", "parts-open", "waiting-parts", "abandoned",
] as const;
const OUTCOME_FINAL = ["closed", "abandoned", "escalation-closed"] as const;
type OutcomeState = Exclude<(typeof OUTCOME_STATES)[number], (typeof OUTCOME_FINAL)[number]>;

/**
 * Who moves each open outcome state (ADR 0103). "system" states move on an observation, a child's
 * end or a guard alone, so every answer from them is optional. Any other role's step from a state
 * is a dispute, an escalation or a stop, and is optional too. guildInstallation checks it.
 */
// oxfmt-ignore
export const OUTCOME_TURNS: Readonly<Record<OutcomeState | "suspended", Turn>> = {
  ordered: "system", going: "system",
  suspended: "system", reopening: "system", consulting: "system",
  "submitted": "system", accepted: "system", "stack-verifying": "system", "stack-cancelling": "system", "main-checking": "system", "release-waiting": "system", "seen-checking": "system",
  "seen-judging": "system", seen: "system", "reopen-granted": "system", "ci-retry-granted": "system",
  designing: ["architect"], proving: ["verifier"], building: ["builder"], escalated: ["chief-of-staff"],
  shaped: ["lead"], reading: ["lead"], merging: ["lead"], "ci-failed": ["lead"], "merge-requested": ["lead"],
  "stack-ci-failed": ["lead"], "main-failed": ["lead"], "release-blocked": ["lead"], released: ["lead"], "seen-waiting": ["lead"], closing: ["lead"],
  "parts-open": ["lead"], "waiting-parts": ["lead"],
};

const reason = t.string({
  nonEmpty: true,
  audience: "agent",
  description: "Why the reviewed build should stop or continue",
});
const reviewAnswer = contract("build-review", t.union({ Suspend: { reason }, Resume: { reason } }));
const reviewAction = contract(
  "review-interruption",
  t.union({
    CompleteReview: {
      reason: t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Why the submitted result requires both additional readings",
      }),
    },
    RecordInterruption: {
      head: t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Exact commit reviewed by the interrupted reader",
      }),
      reader: t.enum(["architect", "verifier", "reviewer"], {
        audience: "agent",
        description: "The reader confirmed to have stopped without a verdict",
      }),
      reason: t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Evidence that the reader stopped without a verdict",
      }),
    },
  }),
);

// A check need that a repo the check does not apply to passes by its id.
function repoCheckNeed(
  repo: FieldRef<"repo", string | undefined>,
  checkNeed: Need,
  naRepos: readonly string[],
): Need {
  const [firstNaRepo, ...restNaRepos] = naRepos;
  return firstNaRepo === undefined
    ? checkNeed
    : anyOf(
        checkNeed,
        outcomeCompare.string({ left: repo, op: "eq", right: firstNaRepo }),
        ...restNaRepos.map((naRepo) =>
          outcomeCompare.string({ left: repo, op: "eq", right: naRepo }),
        ),
      );
}

// oxfmt-ignore
function resultReadings(data: ReturnType<typeof outcomeFields>, review: ReturnType<typeof roundReview>, noOpenEscalation: Need) {
  const { reading, uninterrupted, readingReady } = review;
  const { title, project, round, head, repo, docsPaths, changeKind, readingScope, readers, invariants, outOfScope, priorFindings, proofScenarios, proofChecks, proofFindings } = data;
  const compareString = outcomeCompare.string;
  const full = compareString({ left: readers, op: "eq", right: "full" });
  const notExtended = compareString({ left: data.reviewExtended, op: "eq", right: "none" });
  const originalDesign = compareString({ left: data.reviewRedesign, op: "eq", right: "none" });
  const extraReaders = anyOf(compareString({ left: data.reviewRedesign, op: "ne", right: "none" }), compareString({ left: changeKind, op: "eq", right: "new-shape" }),
    compareString({ left: data.reviewExtended, op: "ne", right: "none" }));
  const onlyReviewer = anyOf(compareString({ left: readers, op: "eq", right: "reviewer" }),
    compareString({ left: readingScope, op: "eq", right: "reviewer" }));
  const resultReading = (reader: typeof architect | typeof verifier | typeof reviewer) =>
    openChild(reading, {
      for: reader,
      data: { outcome: currentCase.id, outcomeTitle: title, doneWhen:data.doneWhen, subtraction:data.subtraction, specRef:data.specRef, project, reader: reader.name, round, head, changeKind, resultKind: data.resultKind, repo, docsPaths, invariants,
        approvalTerms: data.approvalTerms, outOfScope, priorFindings, proofScenarios, proofChecks, proofFindings },
    });
  return [
    step("open-reviewer-reading", { from: "submitted", to: "reading",
      needs: [anyOf(onlyReviewer, compareString({ left: changeKind, op: "ne", right: "new-shape" })), anyOf(onlyReviewer, notExtended), anyOf(onlyReviewer, originalDesign)],
      then: [resultReading(reviewer)] }),
    step("open-verifier-reviewer-readings", { from: "submitted", to: "reading",
      needs: [full, extraReaders,
        compareString({ left: readingScope, op: "eq", right: "verifier-and-reviewer" })],
      then: [resultReading(verifier), resultReading(reviewer)] }),
    step("open-full-readings", { from: "submitted", to: "reading",
      needs: [full, extraReaders,
        compareString({ left: readingScope, op: "eq", right: "full" })],
      then: [resultReading(architect), resultReading(verifier), resultReading(reviewer)] }),
    step("complete-review", { from: "reading", to: "reading", optional: true,
      needs: [answer(chiefOfStaff, reviewAction, ["CompleteReview"]), full, readingReady,
        compareString({ left: changeKind, op: "eq", right: "same-shape" }),
        compareString({ left: readingScope, op: "eq", right: "full" }),
        notExtended, originalDesign, uninterrupted, noOpenEscalation],
      then: [set(data.reviewExtended, cause.fact), resultReading(architect), resultReading(verifier)],
      bound: bound("review-extensions", { max: 2, onLimit: chiefOfStaff }),
      guide: guide`When the submitted result needs independent architecture and proof readings beyond the approved design, explain why. Keep the reviewer's Ready and open both readings on this exact head and round. Use once, before acceptance.` }),
  ];
}

const unusedGuard = (field: FieldRef<string, string>) =>
  outcomeCompare.string({ left: field, op: "eq", right: "none" });

// oxfmt-ignore
function recoveryGuards(data: ReturnType<typeof outcomeFields>) {
  const { extraReopenUsed, waiverUsed, extraDesignReopenUsed, extraCiRetryUsed } = data;
  const unusedWaiver = withGuide(unusedGuard(waiverUsed), guide`One waiver per outcome. Prior waiver: ${waiverUsed}.`);
  const unusedReopen = withGuide(unusedGuard(extraReopenUsed), guide`One extra reopen per outcome, shared across review and merge. Prior grant: ${extraReopenUsed}.`);
  const unusedDesign = withGuide(unusedGuard(extraDesignReopenUsed), guide`One extra design reopen per outcome. Prior grant: ${extraDesignReopenUsed}.`);
  const unusedRetry = withGuide(unusedGuard(extraCiRetryUsed), guide`One extra CI retry per outcome. Prior grant: ${extraCiRetryUsed}.`);
  const reviewLimit = guide`At the review limit use LoopEscalation. Report the failed condition. Prior extra reopen: ${extraReopenUsed}. Interrupted round: ${data.interruptedRound}. A recorded grant is spent. An interrupted round cannot be waived.`;
  return { unusedRedesign: unusedGuard(data.reviewRedesign), unusedReopen, unusedDesign, unusedRetry, unusedWaiver, reviewLimit };
}

// oxfmt-ignore
function roundReview(data: ReturnType<typeof outcomeFields>, noOpenEscalation: Need, max: number) {
  const reading = protocolRef("reading");
  const { round, readingScope } = data;
  const thisReading = { where: { childField: "round", parentField: round }, allowEmpty: false } as const;
  // An old open child does not yet know the new final state. A parent-only marker
  // lets the parent adopt first, then its pending children can adopt in turn.
  const interrupted = outcomeCompare.string({left:data.interruptedRound,op:"ne",right:"none"});
  const uninterrupted = withGuide(outcomeCompare.string({left:data.interruptedRound,op:"eq",right:"none"}),
    guide`Requires an uninterrupted review. Interrupted round: ${data.interruptedRound}.`);
  const requireFull = [set(readingScope, literal("full")),set(data.interruptedRound, literal("none"))];
  return {
    reading, uninterrupted, rejected: anyChildEndedIn(reading, "reopen", thisReading),
    extraReopenInterrupted: (origin: Need) => step("extra-reopen-interrupted", { from: "reopen-granted", to: "building",
      needs: [origin, interrupted, slot("build")], then: requireFull }),
    readingReady: childrenEndedIn(reading, "ready", thisReading),
    readingsEnded: childrenEnded({ protocol: reading, ...thisReading }),
    recordInterruption: step("record-interruption", { from: "reading", to: "reading", optional: true,
      needs: [answer(chiefOfStaff, reviewAction, ["RecordInterruption"]), anyChildEndedIn(reading, "reopen", thisReading), noOpenEscalation],
      bound: bound("reading-interruptions", { max, onLimit: chiefOfStaff }),
      then: [set(data.interruptedReader, fromAnswer("reader")), set(data.interruptedHead, fromAnswer("head")), set(data.interruptedRound, round)],
      guide: guide`Only after another reader formally requested changes on this round, confirm the named reader has stopped without a verdict. Record the evidence. Never interrupt active work or infer a verdict. The rejected round cannot be waived. Any fix requires full review.` }),
    resume: step("resume-reopened", { from: "reopening", to: "building", needs: [uninterrupted, slot("build")] }),
    resumeInterrupted: step("resume-interrupted", { from: "reopening", to: "building", needs: [interrupted, slot("build")],
      then: requireFull }),
  };
}

function outcomeBounds(
  { project }: ReturnType<typeof outcomeFields>,
  options: OutcomeProtocolOptions,
) {
  const projectBound = (max: number, values: Readonly<Record<string, number>>) => ({
    max,
    onLimit: lead,
    ...(Object.keys(values).length > 0 ? { byField: { field: project, values } } : {}),
  });
  const reopen = projectBound(
    options.projection.defaultMaxReopenRounds,
    options.projection.maxReopenRounds,
  );
  const readingReopens = bound("reopens", reopen);
  const mergeReopens = bound("merge-reopens", reopen);
  const escalations = bound(
    "escalations",
    projectBound(options.defaultMaxExchanges, options.projectMaxExchanges),
  );
  const splitParts = bound("max-split-parts", { max: 10, onLimit: lead });
  return { reopen, readingReopens, mergeReopens, escalations, splitParts };
}

function noMergeGate(
  repo: ReturnType<typeof outcomeFields>["repo"],
  mergeNotApplicableRepos: readonly string[],
) {
  const compareString = outcomeCompare.string;
  const [firstNonGhRepo, secondNonGhRepo, ...restNonGhRepos] = mergeNotApplicableRepos.map(
    (naRepo) => compareString({ left: repo, op: "eq", right: naRepo }),
  );
  return firstNonGhRepo === undefined
    ? undefined
    : secondNonGhRepo === undefined
      ? firstNonGhRepo
      : anyOf(firstNonGhRepo, secondNonGhRepo, ...restNonGhRepos);
}
function extensionSteps(
  data: ReturnType<typeof outcomeFields>,
  options: OutcomeProtocolOptions,
  noOpenEscalation: Need,
) {
  if (
    !Object.values(options.projection.budgetsByProject).some((rows) =>
      rows.some((row) => row.mode === "enforce"),
    )
  )
    return [];
  return OUTCOME_STATES.filter(
    (s): s is OutcomeState =>
      s !== "closed" &&
      s !== "abandoned" &&
      s !== "escalation-closed" &&
      s !== "escalated" &&
      OUTCOME_TURNS[s] !== "system",
  ).map((from) =>
    step(`extend-delivery-${from}`, {
      from,
      to: from,
      optional: true,
      needs: [answer(user, extendDelivery), noOpenEscalation],
      then: [append(data.deliveryExtensions, fromAnswer("extension"))],
      bound: bound("delivery-extensions", {
        max: options.defaultMaxExchanges,
        onLimit: chiefOfStaff,
      }),
      guide: guide`Only the User may add an allowance to the delivery root. Record the reason and the additional minutes, USD and rounds. Zero leaves a limit unchanged.`,
    }),
  );
}
function outcomeDisplay(data: ReturnType<typeof outcomeFields>) {
  const {
    title,
    project,
    area,
    doneWhen,
    subtraction,
    outcomeTier,
    changeKind,
    estimatedLines,
    repo,
    head,
    after,
    escalatedFrom,
  } = data;
  return {
    title: guide`${title}`,
    fields: [
      project,
      area,
      doneWhen,
      data.approvalTerms,
      subtraction,
      outcomeTier,
      changeKind,
      estimatedLines,
      repo,
      head,
      data.resultKind,
      after,
      escalatedFrom,
    ],
    sections: [DECISIONS_SECTION],
  };
}
function buildStopSteps(
  data: ReturnType<typeof outcomeFields>,
  resultAnswer: ReturnType<typeof outcomeResultAnswer>,
  noOpenEscalation: Need,
  escalateReopens: Effect,
) {
  const stop = [set(data.escalatedFrom, literal("building")), escalateReopens];
  return [
    step("stop-building", {
      from: "building",
      to: "escalated",
      optional: true,
      needs: [leadAnswers("Stop"), noOpenEscalation],
      then: stop,
      guide: guide`While building, when the work cannot finish (its workspace or premise is gone), answer Stop with a question for the chief of staff; never ask the builder for a result that was not built.`,
    }),
    step("cannot-build", {
      from: "building",
      to: "escalated",
      needs: [answer(builder, resultAnswer, ["CannotBuild"]), noOpenEscalation],
      then: [recordDecisions(data.decisions), ...stop],
      guide: guide`When a stop condition is met or no authorized path remains, report CannotBuild with the evidence and unmet requirement. The chief decides how to proceed. Never submit the unchanged base as Built.`,
    }),
  ];
}

function submissionSteps(
  data: ReturnType<typeof outcomeFields>,
  resultAnswer: ReturnType<typeof outcomeResultAnswer>,
) {
  const revision = [
    set(data.repo, fromAnswer("repo")),
    set(data.head, fromAnswer("head")),
    set(data.mainTarget, fromAnswer("head")),
    ...clearAllStackStateEffects(data),
  ];
  const startRound = [
    set(data.ciAfter, literal("")),
    set(data.releaseAttempt, literal("")),
    set(data.round, cause.fact),
  ];
  return [
    step("result", {
      from: "building",
      to: "submitted",
      guide: guide`On Reopen, cover each part of priorFindings due before Built. Record the command, revisions and expected vs actual result in decisions. Run missing checks. If blocked, Ask. At a stop, answer CannotBuild.`,
      needs: [answer(builder, resultAnswer, ["Built"])],
      then: [
        ...revision,
        set(data.prodChangedLines, fromAnswer("prodChangedLines")),
        set(data.totalChangedLines, fromAnswer("totalChangedLines")),
        set(data.realStartCheck, fromAnswer("realStartCheck")),
        set(data.resultKind, literal("built")),
        ...startRound,
        recordDecisions(data.decisions),
      ],
    }),
    step("already-met", {
      from: "building",
      to: "submitted",
      needs: [answer(builder, resultAnswer, ["AlreadyMet"])],
      then: [
        ...revision,
        set(data.prodChangedLines, 0),
        set(data.totalChangedLines, 0),
        set(data.realStartCheck, literal(NO_REAL_START_CHECK)),
        set(data.metBy, fromAnswer("metBy")),
        set(data.resultKind, literal("already-met")),
        ...startRound,
      ],
    }),
  ];
}

// oxfmt-ignore
export function outcomeProtocol(options: OutcomeProtocolOptions): AnyProtocol {
  const { seen } = outcomeJudgments;
  const { number: compareNumber, string: compareString } = outcomeCompare;
  const { ciGreen, githubMerged, releasePublished, resultDiff, resultProdSize, productionSeen, noRegression } = outcomeChecks(options.projection, options.promotedChecks);
  const resultAnswer = outcomeResultAnswer(options.projection.repoIds);
  const { ciNotApplicableRepos, mergeNotApplicableRepos, releaseNotApplicableRepos, healthNotApplicableRepos } = options.projection;
  const data = outcomeFields(options.projection);
  const { project, title, doneWhen, subtraction, after, area, round, seenAttempt,
    head, repo, changeKind, estimatedLines, prodChangedLines, outcomeTier,
    readingScope, grantedRecheck, ciAfter, escalatedFrom, waivedRound, waiverUsed, extraReopenUsed,
    extraDesignReopenUsed, extraCiRetryUsed, seenBy, readers, regressionClass,
    priorFindings, proofScenarios, proofChecks, proofFindings,
    mainTarget, mainAt, mergeMode } = data;
  const escalation = protocolRef(ESCALATION_PROTOCOL_NAME);
  const noOpenEscalation = childrenEnded({ protocol: escalation, allowEmpty: true });
  const review = roundReview(data, noOpenEscalation, options.defaultMaxExchanges);
  const { reading, uninterrupted, readingReady, readingsEnded } = review;
  const outcome = protocolRef("outcome");

  const thisSeen = { where: { childField: "subject", parentField: seenAttempt }, allowEmpty: false };
  const readingApproved = anyOf(readingReady, compareString({ left: waivedRound, op: "eq", right: round }));
  const escalatedFromIs = (origin: "shaped" | "building" | "result-sizing" | "size-refused" | "reading" | "ci-failed" | "merging" | "merge-requested" | "stack-ci-failed" | "main-failed" | "release-waiting" | "release-blocked") =>
    compareString({ left: escalatedFrom, op: "eq", right: origin });
  // Origins whose GrantExtraReopen grants a fix round on a result already read.
  const fixRoundOrigin = anyOf(escalatedFromIs("reading"), escalatedFromIs("ci-failed"),
    escalatedFromIs("merging"), escalatedFromIs("merge-requested"), escalatedFromIs("main-failed"));
  const { unusedRedesign, unusedReopen, unusedDesign, unusedRetry, unusedWaiver, reviewLimit } = recoveryGuards(data);
  const allChildrenEnded = childrenEnded({ allowEmpty: true });
  const readersAre = (value: "reviewer" | "full") => compareString({ left: readers, op: "eq", right: value });
  // Go enters proving exactly here, so only here does a building outcome carry a proof to send back.
  const proves = [readersAre("full"), anyOf(compareString({ left: changeKind, op: "eq", right: "new-shape" }),
    compareString({ left: data.reviewRedesign, op: "ne", right: "none" }))];
  const judgeSeen = (attempt: ArgInput<string>) => [
    set(seenAttempt, attempt),
    openJudgment(seen, reviewer, head, attempt, project),
  ];

  const consult = (from: "building" | "proving", asker: typeof builder | typeof verifier,
    owner: typeof architect | typeof lead, shape: typeof resultAnswer | typeof proofAnswer) =>
    consultSteps({ from, consulting: "consulting", asker, owner, contract: shape, project,
      consultAsk: data.consultAsk, consultResolution: data.consultResolution, consultFrom: data.consultFrom,
      withdrawGuards: [noOpenEscalation] });
  const {reopen, readingReopens, mergeReopens, escalations, splitParts} = outcomeBounds(data, options);
  const escalateFrom = <const S extends string>(from: S, opts: { readonly guide?: Guide; readonly optional?: true } = {}) =>
    step(`escalate-${from}`, {
      from, to: from, needs: [leadAnswers("LeadEscalation"), noOpenEscalation], bound: escalations,
      ...(opts.guide !== undefined ? { guide: opts.guide } : {}),
      ...(opts.optional === true ? { optional: true } : {}),
      then: [openChild(escalation, { for: chiefOfStaff, seatScopeFrom: project, data: {
        kind: "subject", title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
        area: fromAnswer("area"), escalationQuestion: fromAnswer("question"), project, notes: [],
      } })],
    });
  const recordPriorFindings = set(priorFindings, fromAnswer("findings"));
  const decided = recordDecisions(data.decisions);
  const leadDecides = bound("lead-decides", { max: 20, onLimit: lead });
  const decide = (from: "parts-open" | "waiting-parts") =>
    step(`decide-${from}`, { from, to: from, needs: [leadAnswers("Decide"), noOpenEscalation], then: [decided], bound: leadDecides,
      guide: guide`When a part's Built.decisions binds later parts, record it here so every later part reads it as its parent's decision.` });
  const escalateReopens = openChild(escalation, { for: chiefOfStaff, seatScopeFrom: project, data: {
    kind: "subject", title, doneWhen, area, escalationQuestion: fromAnswer("question"), project, notes: [],
  } });
  const splitPart = (name: string, from: "shaped" | "parts-open", stepGuide?: Guide) =>
    step(name, {
      from, to: "parts-open", needs: [leadAnswers("SplitPart"), compareString({ left: outcomeTier, op: "eq", right: "root" }), noOpenEscalation], bound: splitParts,
      ...(stepGuide !== undefined ? { guide: stepGuide } : {}),
      then: [openChild(outcome, { for: lead, seatScopeFrom: project, data: {
        project, title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
        subtraction, specRef: data.specRef, approvalTerms: data.approvalTerms, after: fromAnswer("after"), outcomeTier: literal("part"),
      } }), decided],
    });

  // CI on the reviewed head gates the merge; CI on mainTarget at mainAt gates release.
  const headCi = {
    green: repoCheckNeed(repo, ciGreen({ repo, head, after: ciAfter, at: literal("head") }), ciNotApplicableRepos),
    failed: [
      checkFailed(ciGreen({ repo, head, after: ciAfter, at: literal("head") })),
      ...ciNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo })),
    ],
  };
  const mainCi = {
    green: repoCheckNeed(repo, ciGreen({ repo, head: mainTarget, after: ciAfter, at: mainAt }), ciNotApplicableRepos),
    failed: [
      checkFailed(ciGreen({ repo, head: mainTarget, after: ciAfter, at: mainAt })),
      ...ciNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo })),
    ],
  };
  const ordinaryMerge = compareString({ left: mergeMode, op: "eq", right: "ordinary" });
  const stackedMerge = compareString({ left: mergeMode, op: "eq", right: "stacked" });
  const mergedNeed = repoCheckNeed(repo, githubMerged({ repo, head }), mergeNotApplicableRepos);
  // A result with no production lines, as GitHub's real diff confirms, ships nothing to wait a release for.
  const noCodeSize = resultProdSize({ repo, head, maxLines: literal(0), attempt: literal("") });
  const noCode = compareNumber({ left: prodChangedLines, op: "eq", right: literal(0) });
  const githubRepo = mergeNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo }));
  const ciEnabledRepo = ciNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo }));
  const releaseEnabledRepo = releaseNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo }));
  const closeHealthNeed = repoCheckNeed(repo, noRegression({ repo, head }), healthNotApplicableRepos);
  const [firstHealthNa, secondHealthNa, ...restHealthNa] = healthNotApplicableRepos.map((naRepo) =>
    compareString({ left: repo, op: "eq", right: naRepo }),
  );
  const autoCloseReleasedSteps =
    firstHealthNa === undefined
      ? []
      : [
          step("auto-close-released", { from: "released", to: "closed",
            needs: [compareString({ left: seenBy, op: "eq", right: "none" }),
              secondHealthNa === undefined ? firstHealthNa : anyOf(firstHealthNa, secondHealthNa, ...restHealthNa),
              allChildrenEnded],
            then: [set(data.endAtReleasedReason, literal("auto-closed: seenBy=none and no health measure configured")),
              set(data.prune, literal("none"))] }),
        ];

  const nonGithubRepoNeed = noMergeGate(repo,mergeNotApplicableRepos);
  return protocol("outcome", {
    start: "ordered",
    final: OUTCOME_FINAL,
    states: options.allowSuspension ? [...OUTCOME_STATES, "suspended"] : OUTCOME_STATES,
    ...(options.allowSuspension ? { standing: ["suspended"] as const }:{}),
    orderBy: "specRef",
    slots: { build: ["proving", "building", "consulting"] },
    children: [escalation, reading, seen.protocol, outcome, consultRef],
    data,
    display: outcomeDisplay(data),
    guide: guide`Moves one project outcome from design through build, review, merge, and close.`,
    upcaster: outcomeUpcaster.id,
    withdraw: {
      roles: [chiefOfStaff],
      states: [
        "ordered", "designing", "shaped", "going",
        "reopening", "proving", "building", "consulting",
        "submitted", "reading", "accepted", "merging", "ci-failed",
      ],
      then: [
        githubCloseOutcomePrs({
          installation: literal(options.projection.installationName),
          project,
          triggerFact: cause.fact,
          resultKind: data.resultKind,
          apiScheme: literal(options.projection.githubApiScheme),
          apiAuthority: literal(options.projection.githubApiAuthority),
        }),
      ],
      guide: guide`Withdraw an outcome from any non-final pre-merge state, cancelling its open children atomically, freeing any build slot, and closing its open pull requests unmerged while keeping independent outcomes ordered inside an escalation open.`,
    },
    steps: [
      step("start", { from: "ordered", to: "designing", needs: [casesEnded({ field: after })] }),
      ...extensionSteps(data,options,noOpenEscalation),
      step("abandon-ordered", { from: "ordered", to: "abandoned", optional: true,
        needs: [leadAnswers("AbandonParts")], then: [set(data.abandonedReason, fromAnswer("reason")), emit(AttemptStoppedMessageKind, {to:chiefOfStaff,payload:{title:data.title}})] }),
      step("design", {
        from: "designing", to: "shaped", needs: [answer(architect, designAnswer)],
        then: [set(data.summary, fromAnswer("summary")), set(data.removes, fromAnswer("removes")),
          set(data.plan, fromAnswer("plan")), set(estimatedLines, fromAnswer("estimatedLines")),
          set(data.sizeReference, fromAnswer("sizeReference")),
          set(changeKind, fromAnswer("changeKind")), set(data.invariants, fromAnswer("invariants")),
          set(data.outOfScope, fromAnswer("outOfScope")), set(round, cause.fact), decided],
      }),
      step("design-reopened", { from: "shaped", to: "designing",
        needs: [leadAnswers("ReopenDesign"), noOpenEscalation], then: [decided],
        bound: bound("design-reopens", reopen) }),
      step("design-loop-escalation", { from: "shaped", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("design-reopened"), noOpenEscalation],
        then: [set(escalatedFrom, literal("shaped")), escalateReopens],
        guide: guide`When the design reopen bound is reached and no further design reopen is possible, use LoopEscalation and report the exhausted bound.` }),
      step("go", { from: "shaped", to: "going", needs: [leadAnswers("Go"), authorize(go), noOpenEscalation], then: [decided],
        guide: guide`Record why the plan covers acceptance, what simpler alternative was considered and why it fits the budget. Answer Go once a case is shaped and you accept the design: telar's build slot holds it in going until a slot frees, so never count slots or hold Go back with telar wait for the build limit.` }),
      step("build", { from: "going", to: "building",
        needs: [slot("build"), anyOf(readersAre("reviewer"), compareString({ left: changeKind, op: "ne", right: "new-shape" })), anyOf(readersAre("reviewer"), unusedRedesign)] }),
      step("prove-before-build", { from: "going", to: "proving", needs: [slot("build"), ...proves] }),
      ...(options.allowSuspension ? [
        step("suspend", { from: "building", to: "suspended", optional: true,
          needs: [answer(chiefOfStaff, reviewAnswer, ["Suspend"]), noOpenEscalation],
          bound: bound("suspensions", { max: options.defaultMaxExchanges, onLimit: chiefOfStaff }),
          guide: guide`Review the stalled build and confirm execution stopped before suspending it. Keep its workspace for resumption.` }),
        step("resume", { from: "suspended", to: "reopening", optional: true,
          needs: [answer(chiefOfStaff, reviewAnswer, ["Resume"])],
          guide: guide`Resume through normal build admission when the blocker is resolved.` }),
      ] : []),
      review.resume, review.resumeInterrupted,
      step("proof-ready", { from: "proving", to: "building", needs: [answer(verifier, proofAnswer, ["Written"])],
        then: [set(proofScenarios, fromAnswer("scenarios")), set(proofChecks, fromAnswer("checks"))] }),
      step("reprove", { from: "building", to: "proving",
        optional: true,
        needs: [leadAnswers("Reprove"), ...proves, noOpenEscalation],
        then: [set(proofFindings, fromAnswer("findings")), decided],
        bound: bound("reproves", { max: 1, onLimit: lead }),
        guide: guide`While building, when the proof misreads the order, answer Reprove with findings naming each proof check or scenario and the words of the order it contradicts; the verifier rewrites the proof. A second dispute uses LoopEscalation.` }),
      step("reprove-loop-escalation", { from: "building", to: "escalated",
        optional: true,
        needs: [leadAnswers("LoopEscalation"), boundReached("reprove"), noOpenEscalation],
        then: [set(escalatedFrom, literal("building")), escalateReopens],
        guide: guide`When the reprove bound is reached and the proof still misreads the order, use LoopEscalation and report the exhausted bound.` }),
      ...buildStopSteps(data, resultAnswer, noOpenEscalation, escalateReopens),
      ...consult("proving", verifier, lead, proofAnswer),
      ...consult("building", builder, architect, resultAnswer),
      escalateFrom("consulting", { optional: true }),
      escalateFrom("shaped", { guide: guide`When the design reopen bound is reached and no further design reopen is possible, use LoopEscalation and report the exhausted bound.` }),

      ...submissionSteps(data, resultAnswer),
      ...resultReadings(data, review, noOpenEscalation),
      review.recordInterruption,
      step("accept", { from: "reading", to: "accepted", needs: [leadAnswers("Accept"), resultDiff({ repo, head }), readingReady, noOpenEscalation], then: [decided],
        guide: guide`If the required readings answered Ready with only non-blocking notes, answer Accept; do not spend Reopen on non-blocking polish.` }),
      step("reopen", { from: "reading", to: "reopening",
        needs: [leadAnswers("Reopen"), readingsEnded, noOpenEscalation],
        then: [set(readingScope, fromAnswer("recheck")), recordPriorFindings, decided],
        bound: readingReopens,
        guide: guide`Reserve Reopen for blocking defects or a Reopen reading; do not spend Reopen on non-blocking polish. Set recheck to "reviewer" for a local fix preserving shape and spec behavior, "verifier-and-reviewer" when verifier reopened or behavior/proofs changed, or "full" when architect reopened or boundaries/APIs/contracts changed.` }),
      step("redesign-from-reading", { from: "reading", to: "designing",
        needs: [leadAnswers("ReopenDesign"), readingsEnded, review.rejected, uninterrupted, noOpenEscalation],
        then: [recordPriorFindings, set(readingScope, literal("full")), set(data.reviewRedesign, cause.fact), decided],
        bound: readingReopens,
        guide: guide`When a rejected result exposes a wrong design assumption, use ReopenDesign on this outcome. Record the failed assumption, a reproducer and the observable result the revised design must achieve. Preserve the existing work and the original order. This spends one reading reopen, shared with Reopen.` }),
      step("dispute-blocker",{from:"reading",to:"escalated",optional:true,
        needs:[leadAnswers("DisputeBlocker"),readingsEnded,review.rejected,uninterrupted,unusedWaiver,noOpenEscalation],
        then:[set(escalatedFrom,literal("reading")),escalateReopens],
        guide:guide`Identify the disputed finding, the exact reviewed head and why the requested change exceeds the order. The chief must independently agree before accepting with a waiver.`}),
      step("loop-escalation", { from: "reading", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("reopen"), readingsEnded, noOpenEscalation],
        then: [set(escalatedFrom, literal("reading")), escalateReopens],
        guide: reviewLimit }),
      escalateFrom("reading", { guide: reviewLimit }),
      // Recovery steps use one-shot `*Used == "none"` guards for strict single use and `max: 2` bounds
      // to satisfy static cycle-boundedness without tripping telar's FirstHit/pending_bound trap on a
      // rejected duplicate attempt (count stays at 1 forever once `*Used` is stamped).
      step("accept-with-waiver", { from: "escalated", to: "accepted",
        needs: [escalationAnswered("AcceptWithWaiver"), escalatedFromIs("reading"), unusedWaiver, uninterrupted, noOpenEscalation],
        then: [set(waivedRound, round), set(data.waivedFindings, fromAnswer("waivedFindings")),
          set(data.waivedFollowUp, fromAnswer("followUp")), set(data.waivedReason, fromAnswer("reason")),
          set(waiverUsed, cause.fact)],
        bound: bound("waivers", { max: 2, onLimit: chiefOfStaff }),
        guide: guide`Only when escalatedFrom is "reading" and waiverUsed is "none" (one-shot). Accept the reviewed result with explicitly waived blocking reading findings: a Built result goes on to merging and an AlreadyMet result to released. This only lifts readingReady for this exact reviewed round and never bypasses ci.green, merge authorization, or health.no-regression. A waiver on an AlreadyMet round never waives that its head is on the default branch.` }),
      // Accept has one step per state, so accepted forks by resultKind: an already-met head has nothing to merge.
      step("to-merge", { from: "accepted", to: "merging",
        needs: [compareString({ left: data.resultKind, op: "eq", right: "built" })] }),
      step("already-met-released", { from: "accepted", to: "released",
        needs: [compareString({ left: data.resultKind, op: "eq", right: "already-met" })] }),
      // One answer has one step per state, so the grant waits in reopen-granted and the origin picks the reading scope.
      step("grant-extra-reopen", { from: "escalated", to: "reopen-granted",
        needs: [escalationAnswered("GrantExtraReopen"), anyOf(escalatedFromIs("building"), escalatedFromIs("result-sizing"), escalatedFromIs("size-refused"), escalatedFromIs("reading"), escalatedFromIs("ci-failed"), escalatedFromIs("merging"), escalatedFromIs("merge-requested"), escalatedFromIs("main-failed")), unusedReopen, noOpenEscalation],
        then: [set(grantedRecheck, fromAnswer("recheck")), recordPriorFindings, set(extraReopenUsed, cause.fact)],
        bound: bound("extra-reopens", { max: 2, onLimit: chiefOfStaff }),
        guide: guide`Only when escalatedFrom is "building", "reading", "ci-failed", "merging", "merge-requested", or "main-failed" and extraReopenUsed is "none" (one-shot). From building, result-sizing, or size-refused it resumes the build and keeps the reading scope, so the first result gets every required reading; otherwise it grants one final builder fix round with explicit blocking findings and selective readingScope recheck.` }),
      step("extra-reopen-resume-build", { from: "reopen-granted", to: "building", needs: [anyOf(escalatedFromIs("building"), escalatedFromIs("result-sizing"), escalatedFromIs("size-refused")), slot("build")] }),
      step("extra-reopen-round", { from: "reopen-granted", to: "building",
        needs: [fixRoundOrigin, uninterrupted, slot("build")], then: [set(readingScope, grantedRecheck)] }),
      review.extraReopenInterrupted(escalatedFromIs("reading")),
      step("grant-extra-design-reopen", { from: "escalated", to: "designing",
        needs: [escalationAnswered("GrantExtraDesignReopen"), anyOf(escalatedFromIs("shaped"), escalatedFromIs("building"), escalatedFromIs("result-sizing"), escalatedFromIs("size-refused")), unusedDesign, noOpenEscalation],
        then: [set(extraDesignReopenUsed, cause.fact)],
        bound: bound("extra-design-reopens", { max: 2, onLimit: chiefOfStaff }),
        guide: guide`Only when escalatedFrom is "shaped", "building", "result-sizing", or "size-refused" and extraDesignReopenUsed is "none" (one-shot). Grant one final architect redesign round with explicit blocking findings.` }),
      // One answer has one step per state, so the granted rerun goes back to where CI failed.
      step("grant-extra-ci-retry", { from: "escalated", to: "ci-retry-granted",
        needs: [escalationAnswered("GrantExtraCiRetry"), anyOf(escalatedFromIs("ci-failed"), escalatedFromIs("main-failed"), escalatedFromIs("stack-ci-failed")), unusedRetry, noOpenEscalation],
        then: [set(ciAfter, fromAnswer("after")), set(extraCiRetryUsed, cause.fact)],
        bound: bound("extra-ci-retries", { max: 2, onLimit: chiefOfStaff }),
        guide: guide`Only when escalatedFrom is "ci-failed", "main-failed", or "stack-ci-failed" and extraCiRetryUsed is "none" (one-shot). Grant one final CI rerun on the same head, merge commit, or stacked reconciliation heads, passing a UTC ISO-8601 timestamp captured right before triggering the rerun in after.` }),
      step("extra-ci-retry-head", { from: "ci-retry-granted", to: "merging", needs: [escalatedFromIs("ci-failed")] }),
      step("extra-ci-retry-main", { from: "ci-retry-granted", to: "main-checking", needs: [escalatedFromIs("main-failed")] }),
      step("extra-ci-retry-stack", { from: "ci-retry-granted", to: "stack-verifying", needs: [escalatedFromIs("stack-ci-failed")] }),
      step("end-escalation", { from: "escalated", to: "escalation-closed",
        needs: [escalationAnswered("EndEscalation"), noOpenEscalation],
        then: [set(data.abandonedReason, fromAnswer("reason"))],
        guide: guide`Always available when escalated. Close this escalated outcome without continuing (unmerged if escalated pre-merge, or stopped after merge if escalated from a post-merge gate) with the reason why work stops here.` }),
      step("merge", { from: "merging", to: "merge-requested",
        needs: [leadAnswers("Merge"), headCi.green, readingApproved, authorize(merge), noOpenEscalation], then: [decided],
        guide: guide`On a GitHub repo, run the merge yourself pinned to the reviewed head SHA (e.g. gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>) and record Merge; on a non-GitHub repo, land the reviewed commit on the default branch directly and record Merge. telar only observes github.merged where applicable and does not merge PRs automatically. Answer Merge only after the merge command succeeded; if GitHub refuses it, do not answer Merge: answer Reopen from merging with the refusal as a finding.` }),
      step("ci-failed", { from: "merging", to: "ci-failed", needs: headCi.failed }),
      step("reopen-merging", { from: "merging", to: "reopening",
        needs: [leadAnswers("Reopen"), noOpenEscalation],
        then: [set(readingScope, fromAnswer("recheck")), recordPriorFindings, decided],
        bound: mergeReopens,
        guide: guide`When a pull request has merge conflicts or needs changes while merging, answer Reopen with findings and recheck (for example "reviewer" for a merge-conflict rebase) so the builder updates the branch and pushes a new head.` }),
      step("merging-loop-escalation", { from: "merging", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("reopen-merging"), noOpenEscalation],
        then: [set(escalatedFrom, literal("merging")), escalateReopens],
        guide: guide`When the merge reopen bound (shared by merging, ci-failed and main-failed) is reached while merging and no further reopen is possible, use LoopEscalation and report the exhausted bound.` }),
      escalateFrom("merging", { guide: guide`When the merge reopen bound (shared by merging, ci-failed and main-failed) is reached while merging and no further reopen is possible, use LoopEscalation and report the exhausted bound.` }),
      step("retry-ci", { from: "ci-failed", to: "merging",
        needs: [leadAnswers("RetryCi"), noOpenEscalation],
        then: [set(ciAfter, fromAnswer("after"))],
        bound: bound("ci-retries", { max: 3, onLimit: lead }),
        guide: guide`Capture a UTC ISO-8601 timestamp right before triggering the rerun (e.g. date -u +%Y-%m-%dT%H:%M:%SZ). On a GitHub repo, trigger the rerun on the same head (e.g. gh run rerun <run> --failed --repo <repo>), then answer RetryCi with that timestamp in after so stale failed runs at or before it are ignored while observing the fresh run.` }),
      step("reopen-ci-failed", { from: "ci-failed", to: "reopening",
        needs: [leadAnswers("Reopen"), noOpenEscalation],
        then: [set(readingScope, fromAnswer("recheck")), recordPriorFindings, decided],
        bound: mergeReopens,
        guide: guide`When CI failed on a genuine defect rather than transient infrastructure, answer Reopen with findings and recheck so the builder fixes the failure and pushes a new head.` }),
      step("ci-loop-escalation", { from: "ci-failed", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), anyOf(boundReached("retry-ci"), boundReached("reopen-ci-failed")), noOpenEscalation],
        then: [set(escalatedFrom, literal("ci-failed")), escalateReopens],
        guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, use LoopEscalation and report the exhausted bound.` }),
      escalateFrom("ci-failed", { guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, use LoopEscalation and report the exhausted bound.` }),
      step("merged", { from: "merge-requested", to: "main-checking", needs: [mergedNeed] }),
      ...stackReconcileSteps({
        data, ciGreen, githubMerged, readingApproved, noOpenEscalation,
        githubRepo, ciEnabledRepo, releaseEnabledRepo, decided, escalateReopens, escalateFrom,
      }),
      // An AlreadyMet outcome that recorded Merge before already-met-released existed has no pull request to merge.
      step("already-met-merge-requested-released", { from: "merge-requested", to: "released",
        needs: [compareString({ left: data.resultKind, op: "eq", right: "already-met" })] }),
      step("reopen-merge-requested", { from: "merge-requested", to: "reopening",
        needs: [leadAnswers("Reopen"), checkFailed(githubMerged({ repo, head })), noOpenEscalation],
        then: [set(readingScope, fromAnswer("recheck")), recordPriorFindings, decided],
        bound: mergeReopens,
        guide: guide`When GitHub refused the merge (for example a conflict with the default branch) and the pull request is not merged, answer Reopen with the refusal as a finding and recheck "reviewer", so the builder rebases and pushes a new head.` }),
      step("merge-requested-loop-escalation", { from: "merge-requested", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), anyOf(boundReached("reopen-merge-requested"), boundReached("reconcile-stack")), anyOf(checkFailed(githubMerged({ repo, head })), boundReached("reconcile-stack")), noOpenEscalation],
        then: [set(escalatedFrom, literal("merge-requested")), escalateReopens],
        guide: guide`When the merge reopen bound is reached with GitHub reporting the PR not merged, or the stack-reconciles bound is reached, use LoopEscalation and report the exhausted bound.` }),
      escalateFrom("merge-requested"),
      step("main-green", { from: "main-checking", to: "release-waiting", needs: [mainCi.green, anyOf(compareNumber({ left: prodChangedLines, op: "gt", right: literal(0) }), stackedMerge)] }),
      step("main-green-no-code", { from: "main-checking", to: "released", needs: [mainCi.green, ordinaryMerge, noCode, ...githubRepo, noCodeSize] }),
      ...(nonGithubRepoNeed === undefined ? []
        : [step("main-green-no-code-na", { from: "main-checking", to: "released", needs: [mainCi.green, ordinaryMerge, noCode, nonGithubRepoNeed] })]),
      step("main-green-code-observed", { from: "main-checking", to: "release-waiting", needs: [mainCi.green, ordinaryMerge, noCode, ...githubRepo, checkFailed(noCodeSize)] }),
      step("main-failed", { from: "main-checking", to: "main-failed", needs: mainCi.failed }),
      escalateFrom("main-checking", { optional: true }),
      ...releaseGateSteps({
        data, releasePublished, releaseNotApplicableRepos, repoCheckNeed,
        ordinaryMerge, stackedMerge, releaseEnabledRepo, noOpenEscalation, decided, escalateReopens, escalateFrom,
      }),
      step("retry-main-ci", { from: "main-failed", to: "main-checking",
        needs: [leadAnswers("RetryCi"), noOpenEscalation],
        then: [set(ciAfter, fromAnswer("after"))],
        bound: bound("ci-retries", { max: 3, onLimit: lead }),
        guide: guide`CI failed on the merge commit. On a flake, capture a UTC ISO-8601 timestamp right before rerunning the failed runs on the merge commit (e.g. gh run rerun <run> --failed --repo <repo>), then answer RetryCi with that timestamp in after.` }),
      step("reopen-main-failed", { from: "main-failed", to: "reopening",
        needs: [leadAnswers("Reopen"), noOpenEscalation],
        then: [set(readingScope, fromAnswer("recheck")), recordPriorFindings, decided],
        bound: mergeReopens,
        guide: guide`When CI on the merge commit failed on a genuine defect, answer Reopen with findings and recheck so the builder opens a fix-forward pull request branched from the current default branch.` }),
      step("main-loop-escalation", { from: "main-failed", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), anyOf(boundReached("retry-main-ci"), boundReached("reopen-main-failed")), noOpenEscalation],
        then: [set(escalatedFrom, literal("main-failed")), escalateReopens],
        guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, use LoopEscalation and report the exhausted bound.` }),
      escalateFrom("main-failed", { guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, use LoopEscalation and report the exhausted bound.` }),

      step("await-seen-check", { from: "released", to: "seen-checking",
        needs: [compareString({ left: seenBy, op: "eq", right: "check" })] }),
      escalateFrom("seen-checking", { optional: true }),
      step("seen-by-check", { from: "seen-checking", to: "seen", needs: [productionSeen({ project, head })] }),
      step("judge-seen", { from: "released", to: "seen-judging",
        needs: [compareString({ left: seenBy, op: "eq", right: "judgment" })], then: judgeSeen(round) }),
      ...autoCloseReleasedSteps,
      step("end-at-released", { from: "released", to: "closing",
        needs: [leadAnswers("EndAtReleased"), compareString({ left: seenBy, op: "eq", right: "none" }),
          ...healthNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo })),
          noOpenEscalation],
        then: [set(data.endAtReleasedReason, fromAnswer("reason")), decided] }),
      escalateFrom("released"),
      step("seen-by-judgment", { from: "seen-judging", to: "seen",
        needs: [childrenEndedIn(seen.protocol, "settled-yes", thisSeen)] }),
      step("seen-refused", { from: "seen-judging", to: "seen-waiting",
        needs: [childrenEndedIn(seen.protocol, "settled-no", thisSeen)] }),
      step("retry-seen", { from: "seen-waiting", to: "seen-judging",
        needs: [leadAnswers("RetrySeen"), noOpenEscalation],
        then: judgeSeen(cause.fact), bound: bound({ max: 5, onLimit: lead }) }),
      step("end-at-released-waiting", { from: "seen-waiting", to: "closing",
        needs: [leadAnswers("EndAtReleased"), noOpenEscalation],
        then: [set(data.endAtReleasedReason, fromAnswer("reason")), decided] }),
      escalateFrom("seen-waiting"),
      step("to-close", { from: "seen", to: "closing" }),
      step("close", { from: "closing", to: "closed",
        needs: [leadAnswers("Close"), closeHealthNeed, allChildrenEnded],
        then: [set(data.prune, fromAnswer("prune"))] }),
      step("close-despite-regression", { from: "closing", to: "closed",
        needs: [answer([lead, chiefOfStaff], leadAnswer, ["CloseDespiteRegression"]),
          authorize.fromField(regressionClass, [acceptRegression, decideAsUser]), allChildrenEnded],
        then: [set(data.regressionMeasure, fromAnswer("measure")), set(data.regressionReason, fromAnswer("reason"))] }),
      escalateFrom("closing"),

      splitPart("split-first-part", "shaped", guide`Keep one builder across stacked PRs by default. Split a root only for independently verifiable outcomes. Record why each needs separate delivery, with after edges only for real dependencies. A line count is never grounds to split.`),
      splitPart("split-part", "parts-open"),
      decide("parts-open"), decide("waiting-parts"),
      step("split-done", { from: "parts-open", to: "waiting-parts", needs: [leadAnswers("SplitDone"), noOpenEscalation] }),
      escalateFrom("parts-open"),
      step("replace-part", { from: "waiting-parts", to: "waiting-parts", needs: [leadAnswers("ReplacePart"), noOpenEscalation], bound: leadDecides, then: [append(data.partReplacements, fromAnswer("replacement")), recordDecisions(data.decisions, { replacement: fromAnswer("replacement") })] }),
      step("parts-done", { from: "waiting-parts", to: "closed",
        needs: [leadAnswers("Close"), childrenEndedIn(outcome, "closed", { allowEmpty: false, replacements: data.partReplacements }), allChildrenEnded],
        then: [set(data.prune, fromAnswer("prune"))] }),
      step("parts-abandoned", { from: "waiting-parts", to: "abandoned",
        needs: [leadAnswers("AbandonParts"), allChildrenEnded], then: [set(data.abandonedReason, fromAnswer("reason")), emit(AttemptStoppedMessageKind, {to:chiefOfStaff,payload:{title:data.title}})] }),
      escalateFrom("waiting-parts"),
    ],
  });
}
