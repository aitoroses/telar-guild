// oxfmt-ignore
import {
  answer, anyOf, append, authorize, bound, boundReached, casesEnded, cause, checkFailed, contract, t,
  childrenEnded, childrenEndedIn, currentCase, fromAnswer, guide, literal, openChild, protocol, protocolRef, set,
  slot, step, type AnyProtocol, type ArgInput, type RecordInput, type FieldRef, type Guide, type Need, type VariantsOf,
} from "telar/spec";
// oxfmt-ignore
import {
  designAnswer, escalationResolutionAnswer, leadAnswer, outcomeChecks, outcomeFields,
  outcomeResultAnswer, proofAnswer, type OutcomeConfigProjection,
} from "./outcome-contracts.ts";
import type { PartReplacement } from "../../messages/index.ts";
// oxfmt-ignore
import {
  acceptRegression, architect, builder, chiefOfStaff, decideAsUser, go, lead, merge, reviewer,
  verifier,
} from "./roles.ts";
import { MAX_PROD_LINES, githubCloseOutcomePrs } from "../../world/index.ts";
import { consultRef, consultSteps } from "./consult.ts";
import type { GatePromotion } from "./checks.ts";
import { ESCALATION_PROTOCOL_NAME } from "./conversation.ts";
import { DECISIONS_SECTION, recordDecisions } from "./decisions.ts";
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
// ReplacePart's withdrawn part and the outcome that delivered it, the pair parts-done reads.
const replacement: RecordInput<PartReplacement> = {
  part: fromAnswer("part"),
  by: fromAnswer("by"),
};
const leadAnswers = (variant: VariantsOf<typeof leadAnswer>) => answer(lead, leadAnswer, [variant]);
const escalationAnswered = (variant: VariantsOf<typeof escalationResolutionAnswer>) =>
  answer(chiefOfStaff, escalationResolutionAnswer, [variant]);

// oxfmt-ignore
const OUTCOME_STATES = [
  "ordered", "closed", "designing", "design-sizing", "design-size-judging", "shaped", "going", "reopening", "proving", "building", "consulting", "result-sizing", "size-refused", "result-sized", "reading", "accepted", "merging", "ci-failed", "merge-requested",
  "main-checking", "main-failed", "release-waiting", "release-blocked", "released", "seen-checking", "seen-judging", "seen-waiting", "seen", "closing",
  "escalated", "reopen-granted", "ci-retry-granted", "escalation-closed", "splitting", "parts-open", "waiting-parts", "abandoned",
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
  ordered: "system", "design-sizing": "system", "design-size-judging": "system", going: "system",
  suspended: "system", reopening: "system", consulting: "system", "result-sizing": "system",
  "result-sized": "system", accepted: "system", "main-checking": "system", "release-waiting": "system", "seen-checking": "system",
  "seen-judging": "system", seen: "system", "reopen-granted": "system", "ci-retry-granted": "system",
  designing: ["architect"], proving: ["verifier"], building: ["builder"], escalated: ["chief-of-staff"],
  shaped: ["lead"], "size-refused": ["lead"], reading: ["lead"], merging: ["lead"], "ci-failed": ["lead"], "merge-requested": ["lead"],
  "main-failed": ["lead"], "release-blocked": ["lead"], released: ["lead"], "seen-waiting": ["lead"], closing: ["lead"],
  splitting: ["lead"], "parts-open": ["lead"], "waiting-parts": ["lead"],
};

const reason = t.string({
  nonEmpty: true,
  audience: "agent",
  description: "Why the reviewed build should stop or continue",
});
const reviewAnswer = contract("build-review", t.union({ Suspend: { reason }, Resume: { reason } }));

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
export function outcomeProtocol(options: OutcomeProtocolOptions): AnyProtocol {
  const { designSize, seen } = outcomeJudgments;
  const { number: compareNumber, string: compareString } = outcomeCompare;
  const { ciGreen, githubMerged, releasePublished, resultProdSize, productionSeen, noRegression } = outcomeChecks(options.projection, options.promotedChecks);
  const resultAnswer = outcomeResultAnswer(options.projection.repoIds);
  const { ciNotApplicableRepos, mergeNotApplicableRepos, releaseNotApplicableRepos, healthNotApplicableRepos } = options.projection;
  const data = outcomeFields(options.projection);
  const { project, title, doneWhen, subtraction, after, area, round, seenAttempt,
    head, repo, docsPaths, changeKind, estimatedLines, prodChangedLines, totalChangedLines, approvedDesignSize, outcomeTier,
    readingScope, grantedRecheck, ciAfter, sizeAttempt, releaseAttempt, escalatedFrom, waivedRound, waiverUsed, extraReopenUsed,
    extraDesignReopenUsed, extraCiRetryUsed, seenBy, readers, regressionClass, invariants, outOfScope,
    priorFindings, proofScenarios, proofChecks, proofFindings } = data;
  const escalation = protocolRef(ESCALATION_PROTOCOL_NAME);
  const reading = protocolRef("reading");
  const outcome = protocolRef("outcome");

  const thisReading = { where: { childField: "round", parentField: round }, allowEmpty: false };
  const thisSize = { where: { childField: "subject", parentField: round }, allowEmpty: false };
  const thisSeen = { where: { childField: "subject", parentField: seenAttempt }, allowEmpty: false };
  const readingReady = childrenEndedIn(reading, "ready", thisReading);
  const readingsEnded = childrenEnded({ protocol: reading, ...thisReading });
  const readingApproved = anyOf(readingReady, compareString({ left: waivedRound, op: "eq", right: round }));
  const escalatedFromIs = (origin: "shaped" | "building" | "result-sizing" | "size-refused" | "reading" | "ci-failed" | "merging" | "merge-requested" | "main-failed" | "release-waiting" | "release-blocked") =>
    compareString({ left: escalatedFrom, op: "eq", right: origin });
  // Origins whose GrantExtraReopen grants a fix round on a result already read.
  const fixRoundOrigin = anyOf(escalatedFromIs("reading"), escalatedFromIs("ci-failed"),
    escalatedFromIs("merging"), escalatedFromIs("merge-requested"), escalatedFromIs("main-failed"));
  const unusedGuard = (field: FieldRef<string, string>) =>
    compareString({ left: field, op: "eq", right: "none" });
  const noOpenEscalation = childrenEnded({ protocol: escalation, allowEmpty: true });
  const allChildrenEnded = childrenEnded({ allowEmpty: true });
  const readersAre = (value: "reviewer" | "full") => compareString({ left: readers, op: "eq", right: value });
  // Go enters proving exactly here, so only here does a building outcome carry a proof to send back.
  const proves = [readersAre("full"), compareString({ left: changeKind, op: "eq", right: "new-shape" })];
  const resultReading = (reader: typeof architect | typeof verifier | typeof reviewer) =>
    openChild(reading, {
      for: reader,
      data: { outcome: currentCase.id, outcomeTitle: title, project, reader: reader.name, round, head, changeKind, resultKind: data.resultKind, repo, docsPaths, invariants,
        outOfScope, priorFindings, proofScenarios, proofChecks, proofFindings },
    });
  const judgeSeen = (attempt: ArgInput<string>) => [
    set(seenAttempt, attempt),
    openJudgment(seen, reviewer, head, attempt, project),
  ];

  const projectBound = (max: number, values: Readonly<Record<string, number>>) => ({
    max,
    onLimit: lead,
    ...(Object.keys(values).length > 0 ? { byField: { field: project, values } } : {}),
  });
  const consult = (from: "building" | "proving", asker: typeof builder | typeof verifier,
    owner: typeof architect | typeof lead, shape: typeof resultAnswer | typeof proofAnswer) =>
    consultSteps({ from, consulting: "consulting", asker, owner, contract: shape, project,
      consultAsk: data.consultAsk, consultResolution: data.consultResolution, consultFrom: data.consultFrom,
      withdrawGuards: [noOpenEscalation] });
  const reopen = projectBound(options.projection.defaultMaxReopenRounds, options.projection.maxReopenRounds);
  const readingReopens = bound("reopens", reopen);
  const mergeReopens = bound("merge-reopens", reopen);
  const sizeReopens = bound("size-reopens", { max: 2, onLimit: lead });
  const sizeRetries = bound("size-retries", { max: 3, onLimit: lead });
  const releaseRetries = bound("release-retries", { max: 3, onLimit: lead });
  const escalations = bound("escalations", projectBound(options.defaultMaxExchanges, options.projectMaxExchanges));
  const splitParts = bound("max-split-parts", { max: 10, onLimit: lead });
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
  const splitPart = (name: string, from: "splitting" | "parts-open", stepGuide?: Guide) =>
    step(name, {
      from, to: "parts-open", needs: [leadAnswers("SplitPart"), noOpenEscalation], bound: splitParts,
      ...(stepGuide !== undefined ? { guide: stepGuide } : {}),
      then: [openChild(outcome, { for: lead, seatScopeFrom: project, data: {
        project, title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
        subtraction, specRef: data.specRef, after: fromAnswer("after"), outcomeTier: literal("part"),
      } }), decided],
    });

  // CI on the reviewed head gates the merge; CI on its merge commit gates release.
  const ciNeeds = (at: "head" | "merge-commit") => ({
    green: repoCheckNeed(repo, ciGreen({ repo, head, after: ciAfter, at }), ciNotApplicableRepos),
    failed: [
      checkFailed(ciGreen({ repo, head, after: ciAfter, at })),
      ...ciNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo })),
    ],
  });
  const headCi = ciNeeds("head");
  const mainCi = ciNeeds("merge-commit");
  const mergedNeed = repoCheckNeed(repo, githubMerged({ repo, head }), mergeNotApplicableRepos);
  const releasedNeed = repoCheckNeed(repo, releasePublished({ repo, head, attempt: releaseAttempt }), releaseNotApplicableRepos);
  // A result with no production lines, as GitHub's real diff confirms, ships nothing to wait a release for.
  const noCodeSize = resultProdSize({ repo, head, maxLines: literal(0), attempt: sizeAttempt });
  const noCode = compareNumber({ left: prodChangedLines, op: "eq", right: literal(0) });
  const githubRepo = mergeNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo }));
  const releaseFailedNeeds = [
    checkFailed(releasePublished({ repo, head, attempt: releaseAttempt })),
    ...releaseNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo })),
  ];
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

  const [firstNonGhRepo, secondNonGhRepo, ...restNonGhRepos] = mergeNotApplicableRepos.map((naRepo) =>
    compareString({ left: repo, op: "eq", right: naRepo }),
  );
  const nonGithubRepoNeed =
    firstNonGhRepo === undefined
      ? undefined
      : secondNonGhRepo === undefined
        ? firstNonGhRepo
        : anyOf(firstNonGhRepo, secondNonGhRepo, ...restNonGhRepos);
  const localSizeSteps =
    nonGithubRepoNeed === undefined
      ? []
      : [
          step("fits-local", { from: "result-sizing", to: "result-sized",
            needs: [compareString({ left: data.resultKind, op: "eq", right: "built" }),
              compareString({ left: changeKind, op: "ne", right: "move" }),
              nonGithubRepoNeed,
              compareNumber({ left: prodChangedLines, op: "le", right: approvedDesignSize }),
              compareNumber({ left: prodChangedLines, op: "le", right: literal(MAX_PROD_LINES) })] }),
          step("too-big-local", { from: "result-sizing", to: "size-refused",
            needs: [compareString({ left: data.resultKind, op: "eq", right: "built" }),
              compareString({ left: changeKind, op: "ne", right: "move" }),
              nonGithubRepoNeed,
              anyOf(compareNumber({ left: prodChangedLines, op: "gt", right: approvedDesignSize }),
                compareNumber({ left: prodChangedLines, op: "gt", right: literal(MAX_PROD_LINES) }))] }),
        ];

  return protocol("outcome", {
    start: "ordered",
    final: OUTCOME_FINAL,
    states: options.allowSuspension ? [...OUTCOME_STATES, "suspended"] : OUTCOME_STATES,
    ...(options.allowSuspension ? { standing: ["suspended"] as const }:{}),
    orderBy: "specRef",
    slots: { build: ["proving", "building", "consulting"] },
    children: [escalation, reading, seen.protocol, outcome, designSize.protocol, consultRef],
    data,
    display: {
      title: guide`${title}`,
      fields: [
        project,
        area,
        doneWhen,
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
    },
    guide: guide`Moves one project outcome from design through build, review, merge, and close.`,
    upcaster: outcomeUpcaster.id,
    withdraw: {
      roles: [chiefOfStaff],
      states: [
        "ordered", "designing", "design-sizing", "design-size-judging", "shaped", "going",
        "reopening", "proving", "building", "consulting", "result-sizing", "size-refused",
        "result-sized", "reading", "accepted", "merging", "ci-failed", "splitting",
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
      step("abandon-ordered", { from: "ordered", to: "abandoned", optional: true,
        needs: [leadAnswers("AbandonParts")], then: [set(data.abandonedReason, fromAnswer("reason"))] }),
      step("design", {
        from: "designing", to: "design-sizing", needs: [answer(architect, designAnswer)],
        then: [set(data.summary, fromAnswer("summary")), set(data.removes, fromAnswer("removes")),
          set(data.plan, fromAnswer("plan")), set(estimatedLines, fromAnswer("estimatedLines")),
          set(data.sizeReference, fromAnswer("sizeReference")),
          set(changeKind, fromAnswer("changeKind")), set(data.invariants, fromAnswer("invariants")),
          set(data.outOfScope, fromAnswer("outOfScope")), set(round, cause.fact), decided],
      }),
      step("design-fits", { from: "design-sizing", to: "shaped",
        needs: [anyOf(compareNumber({ left: estimatedLines, op: "le", right: approvedDesignSize }),
          compareString({ left: changeKind, op: "eq", right: "move" }),
          compareString({ left: outcomeTier, op: "eq", right: "part" }))] }),
      step("design-too-big", { from: "design-sizing", to: "design-size-judging",
        needs: [compareNumber({ left: estimatedLines, op: "gt", right: approvedDesignSize }),
          compareString({ left: changeKind, op: "ne", right: "move" }),
          compareString({ left: outcomeTier, op: "eq", right: "root" })],
        then: [openJudgment(designSize, reviewer, data.plan, round, project)] }),
      step("design-one", { from: "design-size-judging", to: "shaped",
        needs: [childrenEndedIn(designSize.protocol, "settled-one", thisSize)],
        then: [set(approvedDesignSize, estimatedLines)] }),
      step("design-split", { from: "design-size-judging", to: "splitting",
        needs: [childrenEndedIn(designSize.protocol, "settled-split", thisSize)] }),
      step("design-reopened", { from: "shaped", to: "designing",
        needs: [leadAnswers("ReopenDesign"), noOpenEscalation], then: [decided],
        bound: bound("design-reopens", reopen) }),
      step("design-loop-escalation", { from: "shaped", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("design-reopened"), noOpenEscalation],
        then: [set(escalatedFrom, literal("shaped")), escalateReopens],
        guide: guide`When the design reopen bound is reached and no further design reopen is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraDesignReopen or EndEscalation.` }),
      step("go", { from: "shaped", to: "going", needs: [leadAnswers("Go"), authorize(go), noOpenEscalation], then: [decided],
        guide: guide`Answer Go once a case is shaped and you accept the design: telar's build slot holds it in going until a slot frees, so never count slots or hold Go back with telar wait for the build limit.` }),
      step("build", { from: "going", to: "building",
        needs: [slot("build"), anyOf(readersAre("reviewer"), compareString({ left: changeKind, op: "ne", right: "new-shape" }))] }),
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
      step("resume-reopened", { from: "reopening", to: "building", needs: [slot("build")] }),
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
        guide: guide`When the reprove bound is reached and the proof still misreads the order, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraDesignReopen or EndEscalation.` }),
      step("stop-building", { from: "building", to: "escalated", optional: true,
        needs: [leadAnswers("Stop"), noOpenEscalation],
        then: [set(escalatedFrom, literal("building")), escalateReopens],
        guide: guide`While building, when the work cannot finish (its workspace or premise is gone), answer Stop with a question for the chief of staff; never ask the builder for a result that was not built.` }),
      ...consult("proving", verifier, lead, proofAnswer),
      ...consult("building", builder, architect, resultAnswer),
      escalateFrom("consulting", { optional: true }),
      escalateFrom("shaped", { guide: guide`When the design reopen bound is reached and no further design reopen is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraDesignReopen or EndEscalation.` }),

      step("result", { from: "building", to: "result-sizing",
        needs: [answer(builder, resultAnswer, ["Built"])],
        then: [set(repo, fromAnswer("repo")), set(head, fromAnswer("head")),
          set(prodChangedLines, fromAnswer("prodChangedLines")), set(totalChangedLines, fromAnswer("totalChangedLines")),
          set(data.realStartCheck, fromAnswer("realStartCheck")), set(data.resultKind, literal("built")), set(ciAfter, literal("")),
          set(sizeAttempt, literal("")), set(releaseAttempt, literal("")), set(round, cause.fact), decided] }),
      step("already-met", { from: "building", to: "result-sizing",
        needs: [answer(builder, resultAnswer, ["AlreadyMet"])],
        then: [set(repo, fromAnswer("repo")), set(head, fromAnswer("head")),
          set(prodChangedLines, 0), set(totalChangedLines, 0), set(data.realStartCheck, literal(NO_REAL_START_CHECK)),
          set(data.metBy, fromAnswer("metBy")), set(data.resultKind, literal("already-met")), set(ciAfter, literal("")),
          set(sizeAttempt, literal("")), set(releaseAttempt, literal("")), set(round, cause.fact)] }),
      step("fits-bypass", { from: "result-sizing", to: "result-sized",
        needs: [anyOf(compareString({ left: data.resultKind, op: "eq", right: "already-met" }),
          compareString({ left: changeKind, op: "eq", right: "move" }))] }),
      step("fits", { from: "result-sizing", to: "result-sized",
        needs: [compareString({ left: data.resultKind, op: "eq", right: "built" }),
          compareString({ left: changeKind, op: "ne", right: "move" }),
          ...githubRepo,
          resultProdSize({ repo, head, maxLines: approvedDesignSize, attempt: sizeAttempt })] }),
      step("too-big", { from: "result-sizing", to: "size-refused",
        needs: [compareString({ left: data.resultKind, op: "eq", right: "built" }),
          compareString({ left: changeKind, op: "ne", right: "move" }),
          ...githubRepo,
          checkFailed(resultProdSize({ repo, head, maxLines: approvedDesignSize, attempt: sizeAttempt }))] }),
      ...localSizeSteps,
      step("stop-result-sizing", { from: "result-sizing", to: "escalated", optional: true,
        needs: [leadAnswers("Stop"), noOpenEscalation],
        then: [set(escalatedFrom, literal("result-sizing")), escalateReopens],
        guide: guide`While result-sizing waits on an outside service that cannot complete, answer Stop with a question for the chief of staff to escalate the outcome.` }),
      escalateFrom("result-sizing", { optional: true }),
      step("retry-size", { from: "size-refused", to: "result-sizing",
        needs: [leadAnswers("RetrySize"), noOpenEscalation],
        then: [set(sizeAttempt, cause.fact), decided],
        bound: sizeRetries,
        guide: guide`When result.prod-size failed because GitHub auth or a rate limit blocked the observer (check telar case links for observer-error), restore access or wait for the rate limit to reset and answer RetrySize to observe the PR size again without bypassing the size gate.` }),
      step("split-size-refused", { from: "size-refused", to: "parts-open",
        needs: [leadAnswers("SplitPart"), compareString({ left: outcomeTier, op: "eq", right: "root" }), noOpenEscalation],
        bound: splitParts,
        then: [openChild(outcome, { for: lead, seatScopeFrom: project, data: {
          project, title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
          subtraction, specRef: data.specRef, after: fromAnswer("after"), outcomeTier: literal("part"),
        } }), decided],
        guide: guide`Use when a built non-move PR exceeded min(approvedDesignSize, 1,000) production lines—measured either by a size-refusal link in telar case (GitHub repos) or by the recorded prodChangedLines above the limit (non-GitHub repos). Never use for an observer-error link (which uses RetrySize after access recovers, or Stop/LoopEscalation). On a root outcome with a measured overrun, split into stacked flat sibling parts (<= 1,000 production lines each, target 600-800) with after edges for sequential dependencies.` }),
      step("reopen-size-refused", { from: "size-refused", to: "reopening",
        needs: [leadAnswers("Reopen"), noOpenEscalation],
        then: [set(data.sizeFindings, fromAnswer("findings")), decided],
        bound: sizeReopens,
        guide: guide`Use when a built non-move PR exceeded min(approvedDesignSize, 1,000) production lines—measured either by a size-refusal link in telar case (GitHub repos) or by the recorded prodChangedLines above the limit (non-GitHub repos). Never use for an observer-error link (which uses RetrySize after access recovers, or Stop/LoopEscalation). Return the oversized build to the builder to shrink or split into stacked parts (<= 1,000 production lines each) before reading. Persists the lead's findings in data.sizeFindings for the builder without touching priorFindings, uses the dedicated size-reopens bound (max 2), and spends zero reading reopens.` }),
      step("size-refused-loop-escalation", { from: "size-refused", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), anyOf(boundReached("reopen-size-refused"), boundReached("retry-size")), noOpenEscalation],
        then: [set(escalatedFrom, literal("size-refused")), escalateReopens],
        guide: guide`When the size-reopens or size-retries bound is reached and no further recovery is possible, use LoopEscalation so the chief of staff can resolve the outcome directly with GrantExtraReopen, GrantExtraDesignReopen, or EndEscalation.` }),
      step("stop-size-refused", { from: "size-refused", to: "escalated",
        needs: [leadAnswers("Stop"), noOpenEscalation],
        then: [set(escalatedFrom, literal("size-refused")), escalateReopens],
        guide: guide`Stop an outcome whose size gate cannot finish or whose oversized PR cannot be trimmed or split here, and escalate to the chief of staff.` }),
      escalateFrom("size-refused", { guide: guide`When the size-reopens or size-retries bound is reached and no further recovery is possible, use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly.` }),
      step("open-reviewer-reading", { from: "result-sized", to: "reading",
        needs: [anyOf(readersAre("reviewer"), compareString({ left: changeKind, op: "ne", right: "new-shape" }),
          compareString({ left: readingScope, op: "eq", right: "reviewer" }))],
        then: [resultReading(reviewer)] }),
      step("open-verifier-reviewer-readings", { from: "result-sized", to: "reading",
        needs: [readersAre("full"), compareString({ left: changeKind, op: "eq", right: "new-shape" }),
          compareString({ left: readingScope, op: "eq", right: "verifier-and-reviewer" })],
        then: [resultReading(verifier), resultReading(reviewer)] }),
      step("open-full-readings", { from: "result-sized", to: "reading",
        needs: [readersAre("full"), compareString({ left: changeKind, op: "eq", right: "new-shape" }),
          compareString({ left: readingScope, op: "eq", right: "full" })],
        then: [resultReading(architect), resultReading(verifier), resultReading(reviewer)] }),
      step("accept", { from: "reading", to: "accepted", needs: [leadAnswers("Accept"), readingReady, noOpenEscalation], then: [decided],
        guide: guide`If the required readings answered Ready with only non-blocking notes, answer Accept; do not spend Reopen on non-blocking polish.` }),
      step("reopen", { from: "reading", to: "reopening",
        needs: [leadAnswers("Reopen"), readingsEnded, noOpenEscalation],
        then: [set(readingScope, fromAnswer("recheck")), recordPriorFindings, decided],
        bound: readingReopens,
        guide: guide`Reserve Reopen for blocking defects or a Reopen reading; do not spend Reopen on non-blocking polish. Set recheck to "reviewer" for a local fix preserving shape and spec behavior, "verifier-and-reviewer" when verifier reopened or behavior/proofs changed, or "full" when architect reopened or boundaries/APIs/contracts changed.` }),
      step("loop-escalation", { from: "reading", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("reopen"), readingsEnded, noOpenEscalation],
        then: [set(escalatedFrom, literal("reading")), escalateReopens],
        guide: guide`When the reading reopen bound is reached and no further reopen is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with AcceptWithWaiver, GrantExtraReopen, or EndEscalation.` }),
      escalateFrom("reading", { guide: guide`When the reading reopen bound is reached and no further reopen is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with AcceptWithWaiver, GrantExtraReopen, or EndEscalation.` }),
      // Recovery steps use one-shot `*Used == "none"` guards for strict single use and `max: 2` bounds
      // to satisfy static cycle-boundedness without tripping telar's FirstHit/pending_bound trap on a
      // rejected duplicate attempt (count stays at 1 forever once `*Used` is stamped).
      step("accept-with-waiver", { from: "escalated", to: "accepted",
        needs: [escalationAnswered("AcceptWithWaiver"), escalatedFromIs("reading"), unusedGuard(waiverUsed), noOpenEscalation],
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
        needs: [escalationAnswered("GrantExtraReopen"), anyOf(escalatedFromIs("building"), escalatedFromIs("result-sizing"), escalatedFromIs("size-refused"), escalatedFromIs("reading"), escalatedFromIs("ci-failed"), escalatedFromIs("merging"), escalatedFromIs("merge-requested"), escalatedFromIs("main-failed")), unusedGuard(extraReopenUsed), noOpenEscalation],
        then: [set(grantedRecheck, fromAnswer("recheck")), recordPriorFindings, set(extraReopenUsed, cause.fact)],
        bound: bound("extra-reopens", { max: 2, onLimit: chiefOfStaff }),
        guide: guide`Only when escalatedFrom is "building", "result-sizing", "size-refused", "reading", "ci-failed", "merging", "merge-requested", or "main-failed" and extraReopenUsed is "none" (one-shot). From building, result-sizing, or size-refused it resumes the build and keeps the reading scope, so the first result gets every required reading; otherwise it grants one final builder fix round with explicit blocking findings and selective readingScope recheck.` }),
      step("extra-reopen-resume-build", { from: "reopen-granted", to: "building", needs: [anyOf(escalatedFromIs("building"), escalatedFromIs("result-sizing"), escalatedFromIs("size-refused")), slot("build")] }),
      step("extra-reopen-round", { from: "reopen-granted", to: "building",
        needs: [fixRoundOrigin, slot("build")], then: [set(readingScope, grantedRecheck)] }),
      step("grant-extra-design-reopen", { from: "escalated", to: "designing",
        needs: [escalationAnswered("GrantExtraDesignReopen"), anyOf(escalatedFromIs("shaped"), escalatedFromIs("building"), escalatedFromIs("result-sizing"), escalatedFromIs("size-refused")), unusedGuard(extraDesignReopenUsed), noOpenEscalation],
        then: [set(extraDesignReopenUsed, cause.fact)],
        bound: bound("extra-design-reopens", { max: 2, onLimit: chiefOfStaff }),
        guide: guide`Only when escalatedFrom is "shaped", "building", "result-sizing", or "size-refused" and extraDesignReopenUsed is "none" (one-shot). Grant one final architect redesign round with explicit blocking findings.` }),
      // One answer has one step per state, so the granted rerun goes back to where CI failed.
      step("grant-extra-ci-retry", { from: "escalated", to: "ci-retry-granted",
        needs: [escalationAnswered("GrantExtraCiRetry"), anyOf(escalatedFromIs("ci-failed"), escalatedFromIs("main-failed")), unusedGuard(extraCiRetryUsed), noOpenEscalation],
        then: [set(ciAfter, fromAnswer("after")), set(extraCiRetryUsed, cause.fact)],
        bound: bound("extra-ci-retries", { max: 2, onLimit: chiefOfStaff }),
        guide: guide`Only when escalatedFrom is "ci-failed" or "main-failed" and extraCiRetryUsed is "none" (one-shot). Grant one final CI rerun on the same head or its merge commit, passing a UTC ISO-8601 timestamp captured right before triggering the rerun in after.` }),
      step("extra-ci-retry-head", { from: "ci-retry-granted", to: "merging", needs: [escalatedFromIs("ci-failed")] }),
      step("extra-ci-retry-main", { from: "ci-retry-granted", to: "main-checking", needs: [escalatedFromIs("main-failed")] }),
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
        guide: guide`When the merge reopen bound (shared by merging, ci-failed and main-failed) is reached while merging and no further reopen is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraReopen or EndEscalation.` }),
      escalateFrom("merging", { guide: guide`When the merge reopen bound (shared by merging, ci-failed and main-failed) is reached while merging and no further reopen is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraReopen or EndEscalation.` }),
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
        guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraReopen, GrantExtraCiRetry, or EndEscalation.` }),
      escalateFrom("ci-failed", { guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraReopen, GrantExtraCiRetry, or EndEscalation.` }),
      step("merged", { from: "merge-requested", to: "main-checking", needs: [mergedNeed] }),
      // An AlreadyMet outcome that recorded Merge before already-met-released existed has no pull request to merge.
      step("already-met-merge-requested-released", { from: "merge-requested", to: "released",
        needs: [compareString({ left: data.resultKind, op: "eq", right: "already-met" })] }),
      step("reopen-merge-requested", { from: "merge-requested", to: "reopening",
        needs: [leadAnswers("Reopen"), checkFailed(githubMerged({ repo, head })), noOpenEscalation],
        then: [set(readingScope, fromAnswer("recheck")), recordPriorFindings, decided],
        bound: mergeReopens,
        guide: guide`When GitHub refused the merge (for example a conflict with the default branch) and the pull request is not merged, answer Reopen with the refusal as a finding and recheck "reviewer", so the builder rebases and pushes a new head.` }),
      step("merge-requested-loop-escalation", { from: "merge-requested", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("reopen-merge-requested"), checkFailed(githubMerged({ repo, head })), noOpenEscalation],
        then: [set(escalatedFrom, literal("merge-requested")), escalateReopens],
        guide: guide`When the merge reopen bound (shared by merging, ci-failed, merge-requested and main-failed) is reached while merge-requested, GitHub reports the pull request not merged, and no further reopen is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraReopen or EndEscalation.` }),
      escalateFrom("merge-requested"),
      step("main-green", { from: "main-checking", to: "release-waiting", needs: [mainCi.green, compareNumber({ left: prodChangedLines, op: "gt", right: literal(0) })] }),
      step("main-green-no-code", { from: "main-checking", to: "released", needs: [mainCi.green, noCode, ...githubRepo, noCodeSize] }),
      ...(nonGithubRepoNeed === undefined ? []
        : [step("main-green-no-code-na", { from: "main-checking", to: "released", needs: [mainCi.green, noCode, nonGithubRepoNeed] })]),
      step("main-green-code-observed", { from: "main-checking", to: "release-waiting", needs: [mainCi.green, noCode, ...githubRepo, checkFailed(noCodeSize)] }),
      step("main-failed", { from: "main-checking", to: "main-failed", needs: mainCi.failed }),
      escalateFrom("main-checking", { optional: true }),
      step("released", { from: "release-waiting", to: "released", needs: [releasedNeed] }),
      step("release-check-failed", { from: "release-waiting", to: "release-blocked", needs: releaseFailedNeeds }),
      step("stop-release-waiting", { from: "release-waiting", to: "escalated", optional: true,
        needs: [leadAnswers("Stop"), noOpenEscalation],
        then: [set(escalatedFrom, literal("release-waiting")), escalateReopens],
        guide: guide`While release-waiting waits on an outside service that cannot complete, answer Stop with a question for the chief of staff to escalate the outcome.` }),
      escalateFrom("release-waiting", { optional: true }),
      step("retry-release", { from: "release-blocked", to: "release-waiting",
        needs: [leadAnswers("RetryRelease"), noOpenEscalation],
        then: [set(releaseAttempt, cause.fact), decided],
        bound: releaseRetries,
        guide: guide`When release.published failed because GitHub auth or a rate limit blocked the observer (check telar case links for observer-error), restore access or wait for the rate limit to reset and answer RetryRelease to observe the release gate again without bypassing it.` }),
      step("release-blocked-loop-escalation", { from: "release-blocked", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("retry-release"), noOpenEscalation],
        then: [set(escalatedFrom, literal("release-blocked")), escalateReopens],
        guide: guide`When the release-retries bound is reached and GitHub still refuses release.published, use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with EndEscalation.` }),
      step("stop-release-blocked", { from: "release-blocked", to: "escalated",
        needs: [leadAnswers("Stop"), noOpenEscalation],
        then: [set(escalatedFrom, literal("release-blocked")), escalateReopens],
        guide: guide`Stop an outcome whose release gate GitHub keeps refusing and escalate to the chief of staff.` }),
      escalateFrom("release-blocked", { guide: guide`When the release-retries bound is reached and no further retry is possible, use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly.` }),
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
        guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraReopen, GrantExtraCiRetry, or EndEscalation.` }),
      escalateFrom("main-failed", { guide: guide`When the retry bound or the merge reopen bound (shared by merging, ci-failed and main-failed) is reached and no further recovery is possible, always use LoopEscalation (not LeadEscalation) so the chief of staff can resolve the outcome directly with GrantExtraReopen, GrantExtraCiRetry, or EndEscalation.` }),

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

      splitPart("split-first-part", "splitting", guide`Emit all flat sibling SplitParts from the architect's plan in one pass with after edges for sequential dependencies; never emit one small slice plus one oversized remainder because split parts cannot split again.`),
      splitPart("split-part", "parts-open"),
      decide("parts-open"), decide("waiting-parts"),
      step("split-done", { from: "parts-open", to: "waiting-parts", needs: [leadAnswers("SplitDone"), noOpenEscalation] }),
      escalateFrom("splitting"),
      escalateFrom("parts-open"),
      step("replace-part", { from: "waiting-parts", to: "waiting-parts", needs: [leadAnswers("ReplacePart"), noOpenEscalation], bound: leadDecides, then: [append(data.partReplacements, replacement), decided] }),
      step("parts-done", { from: "waiting-parts", to: "closed",
        needs: [leadAnswers("Close"), childrenEndedIn(outcome, "closed", { allowEmpty: false, replacements: data.partReplacements }), allChildrenEnded],
        then: [set(data.prune, fromAnswer("prune"))] }),
      step("parts-abandoned", { from: "waiting-parts", to: "abandoned",
        needs: [leadAnswers("AbandonParts"), allChildrenEnded], then: [set(data.abandonedReason, fromAnswer("reason"))] }),
      escalateFrom("waiting-parts"),
    ],
  });
}
