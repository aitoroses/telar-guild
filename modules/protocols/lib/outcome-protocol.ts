// oxfmt-ignore
import {
  answer, authorize, bound, boundReached, cause, childrenEnded, childrenEndedIn, fromAnswer,
  openChild, protocol, protocolRef, set, step, type AnyProtocol, type ArgInput, type VariantsOf,
} from "telar/spec";
// oxfmt-ignore
import {
  designAnswer, leadAnswer, outcomeChecks, outcomeFields, resultAnswer,
  type OutcomeConfigProjection,
} from "./outcome-contracts.ts";
// oxfmt-ignore
import {
  acceptRegression, architect, builder, chiefOfStaff, decideAsUser, go, lead, merge, reviewer,
  user, verifier,
} from "./roles.ts";
import { openJudgment, outcomeCompare, outcomeJudgments } from "./sizing.ts";

interface OutcomeProtocolOptions {
  readonly defaultMaxExchanges: number;
  readonly projectMaxExchanges: Readonly<Record<string, number>>;
  readonly projection: OutcomeConfigProjection;
}

const leadAnswers = (variant: VariantsOf<typeof leadAnswer>) => answer(lead, leadAnswer, [variant]);

// oxfmt-ignore
export function outcomeProtocol(options: OutcomeProtocolOptions): AnyProtocol {
  const { designSize, resultSize, seen } = outcomeJudgments;
  const { number: compareNumber, bool: compareBool, string: compareString } = outcomeCompare;
  const { ciGreen, productionSeen, productionSeenLog, noRegression } = outcomeChecks(options.projection);
  const { ciNotApplicableRepos, productionLogProjects } = options.projection;
  const data = outcomeFields(options.projection);
  const { project, title, doneWhen, subtraction, governingDecisions, area, round, seenAttempt,
    head, repo, changesShape, estimatedLines, changedLines, sizeLimit, seenBy, regressionClass } = data;
  const conversation = protocolRef("conversation");
  const reading = protocolRef("reading");
  const proof = protocolRef("proof");
  const outcome = protocolRef("outcome");

  const thisReading = { where: { childField: "round", parentField: round }, allowEmpty: false };
  const thisSize = { where: { childField: "subject", parentField: round }, allowEmpty: false };
  const thisSeen = { where: { childField: "subject", parentField: seenAttempt }, allowEmpty: false };
  const readingReady = childrenEndedIn(reading, "ready", thisReading);
  const proofWritten = childrenEndedIn(proof, "written", { allowEmpty: false });
  const allChildrenEnded = childrenEnded({ allowEmpty: true });
  const designReading = openChild(reading, { for: architect, data: { reader: architect.name, round } });
  const resultReading = (reader: typeof architect | typeof verifier | typeof reviewer) =>
    openChild(reading, { for: reader, data: { reader: reader.name, round, head } });
  const judgeSeen = (attempt: ArgInput<string>) => [
    set(seenAttempt, attempt),
    openJudgment(seen, reviewer, head, attempt),
  ];

  const projectBound = (max: number, values: Readonly<Record<string, number>>) => ({
    max,
    onLimit: lead,
    ...(Object.keys(values).length > 0 ? { byField: { field: project, values } } : {}),
  });
  const reopen = projectBound(options.projection.defaultMaxReopenRounds, options.projection.maxReopenRounds);
  const escalations = bound("escalations", projectBound(options.defaultMaxExchanges, options.projectMaxExchanges));
  const splitParts = bound("max-split-parts", { max: 10, onLimit: lead });
  const escalateFrom = <const S extends string>(from: S) =>
    step(`escalate-${from}`, {
      from, to: from, needs: [leadAnswers("LeadEscalation")], bound: escalations,
      then: [openChild(conversation, { for: chiefOfStaff, seatScopeFrom: project, data: {
        kind: "subject", title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
        area: fromAnswer("area"), escalationQuestion: fromAnswer("question"), project, notes: [],
      } })],
    });
  const escalateReopens = openChild(conversation, { for: chiefOfStaff, seatScopeFrom: project, data: {
    kind: "subject", title, doneWhen, area, escalationQuestion: fromAnswer("question"), project, notes: [],
  } });
  const splitPart = (name: string, from: "splitting" | "parts-open") =>
    step(name, {
      from, to: "parts-open", needs: [leadAnswers("SplitPart")], bound: splitParts,
      then: [openChild(outcome, { for: lead, seatScopeFrom: project, data: {
        project, title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
        subtraction, governingDecisions,
      } })],
    });

  return protocol("outcome", {
    start: "ordered",
    final: ["closed", "abandoned", "escalation-closed"],
    states: [
      "ordered", "closed", "designing", "design-sizing", "design-size-judging", "design-review",
      "shaped", "building", "result-sizing", "size-judging", "result-sized", "reading", "merging",
      ...(ciNotApplicableRepos.length > 0 ? ["merging-no-ci"] as const : []),
      "released", "seen-checking",
      ...(productionSeenLog !== undefined ? ["seen-checking-log"] as const : []),
      "seen-judging", "seen-waiting", "seen", "closing",
      "escalated", "escalation-closed", "splitting", "parts-open", "waiting-parts", "abandoned",
    ],
    children: [conversation, reading, proof, seen.protocol, outcome, resultSize.protocol, designSize.protocol],
    data,
    steps: [
      step("start", { from: "ordered", to: "designing" }),
      step("design", {
        from: "designing", to: "design-sizing", needs: [answer(builder, designAnswer)],
        then: [set(data.summary, fromAnswer("summary")), set(data.removes, fromAnswer("removes")),
          set(data.plan, fromAnswer("plan")), set(estimatedLines, fromAnswer("estimatedLines")),
          set(changesShape, fromAnswer("changesShape")), set(round, cause.fact)],
      }),
      step("design-fits", { from: "design-sizing", to: "design-review",
        needs: [compareNumber({ left: estimatedLines, op: "le", right: sizeLimit })], then: [designReading] }),
      step("design-too-big", { from: "design-sizing", to: "design-size-judging",
        needs: [compareNumber({ left: estimatedLines, op: "gt", right: sizeLimit })],
        then: [openJudgment(designSize, reviewer, data.plan, round)] }),
      step("design-one", { from: "design-size-judging", to: "design-review",
        needs: [childrenEndedIn(designSize.protocol, "settled-one", thisSize)], then: [designReading] }),
      step("design-split", { from: "design-size-judging", to: "splitting",
        needs: [childrenEndedIn(designSize.protocol, "settled-split", thisSize)] }),
      step("design-reviewed", { from: "design-review", to: "shaped", needs: [readingReady] }),
      step("design-reopened", { from: "design-review", to: "designing",
        needs: [leadAnswers("Reopen"), childrenEndedIn(reading, "reopen", thisReading)],
        bound: bound("design-reopens", reopen) }),
      step("design-loop-escalation", { from: "design-review", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("design-reopened")], then: [escalateReopens] }),
      escalateFrom("design-review"),
      step("go", { from: "shaped", to: "building", needs: [leadAnswers("Go"), authorize(go)],
        then: [openChild(proof, { for: verifier, data: { project, title, doneWhen, subtraction } })] }),
      escalateFrom("shaped"),

      step("result", { from: "building", to: "result-sizing",
        needs: [answer(builder, resultAnswer, ["Built"]), proofWritten],
        then: [set(repo, fromAnswer("repo")), set(head, fromAnswer("head")),
          set(changedLines, fromAnswer("changedLines")), set(round, cause.fact)] }),
      step("already-met", { from: "building", to: "result-sizing",
        needs: [answer(builder, resultAnswer, ["AlreadyMet"]), proofWritten],
        then: [set(repo, fromAnswer("repo")), set(head, fromAnswer("head")),
          set(changedLines, 0), set(data.metBy, fromAnswer("metBy")), set(round, cause.fact)] }),
      step("fits", { from: "result-sizing", to: "result-sized",
        needs: [compareNumber({ left: changedLines, op: "le", right: sizeLimit })] }),
      step("too-big", { from: "result-sizing", to: "size-judging",
        needs: [compareNumber({ left: changedLines, op: "gt", right: sizeLimit })],
        then: [openJudgment(resultSize, reviewer, head, round)] }),
      step("review-as-one", { from: "size-judging", to: "result-sized",
        needs: [childrenEndedIn(resultSize.protocol, "settled-one", thisSize)] }),
      step("split", { from: "size-judging", to: "splitting",
        needs: [childrenEndedIn(resultSize.protocol, "settled-split", thisSize)] }),
      step("open-reviewer-reading", { from: "result-sized", to: "reading",
        needs: [compareBool({ left: changesShape, op: "eq", right: false })], then: [resultReading(reviewer)] }),
      step("open-full-readings", { from: "result-sized", to: "reading",
        needs: [compareBool({ left: changesShape, op: "eq", right: true })],
        then: [resultReading(architect), resultReading(verifier), resultReading(reviewer)] }),
      step("accept", { from: "reading", to: "merging", needs: [
        leadAnswers("Accept"),
        ...ciNotApplicableRepos.map((naRepo) => compareString({ left: repo, op: "ne", right: naRepo })),
        readingReady,
      ] }),
      ...ciNotApplicableRepos.map((naRepo) =>
        step(`accept-no-ci-${naRepo}`, { from: "reading", to: "merging-no-ci",
          needs: [leadAnswers("Accept"), compareString({ left: repo, op: "eq", right: naRepo }), readingReady] }),
      ),
      step("reopen", { from: "reading", to: "building",
        needs: [leadAnswers("Reopen"), childrenEnded({ protocol: reading, ...thisReading })],
        bound: bound("reopens", reopen) }),
      step("loop-escalation", { from: "reading", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("reopen")], then: [escalateReopens] }),
      escalateFrom("reading"),
      step("escalation-ended", { from: "escalated", to: "escalation-closed",
        needs: [childrenEnded({ protocol: conversation, allowEmpty: false })] }),
      step("merge", { from: "merging", to: "released",
        needs: [leadAnswers("Merge"), ciGreen({ repo, head }), readingReady, authorize(merge)] }),
      escalateFrom("merging"),
      ...(ciNotApplicableRepos.length > 0
        ? [
            step("merge-no-ci", { from: "merging-no-ci", to: "released",
              needs: [leadAnswers("Merge"), readingReady, authorize(merge)] }),
            escalateFrom("merging-no-ci"),
          ]
        : []),

      step("await-seen-check", { from: "released", to: "seen-checking",
        needs: [
          compareString({ left: seenBy, op: "eq", right: "check" }),
          ...productionLogProjects.map((p) => compareString({ left: project, op: "ne", right: p })),
        ] }),
      escalateFrom("seen-checking"),
      step("seen-by-check", { from: "seen-checking", to: "seen", needs: [productionSeen({ project, head })] }),
      ...(productionSeenLog !== undefined
        ? [
            ...productionLogProjects.map((p) =>
              step(`await-seen-check-log-${p}`, { from: "released", to: "seen-checking-log",
                needs: [
                  compareString({ left: seenBy, op: "eq", right: "check" }),
                  compareString({ left: project, op: "eq", right: p }),
                ] }),
            ),
            escalateFrom("seen-checking-log"),
            step("seen-by-log-check", { from: "seen-checking-log", to: "seen",
              needs: [productionSeenLog({ project, head })] }),
          ]
        : []),
      step("judge-seen", { from: "released", to: "seen-judging",
        needs: [compareString({ left: seenBy, op: "eq", right: "judgment" })], then: judgeSeen(round) }),
      step("end-at-released", { from: "released", to: "closing",
        needs: [leadAnswers("EndAtReleased"), compareString({ left: seenBy, op: "eq", right: "none" })],
        then: [set(data.endAtReleasedReason, fromAnswer("reason"))] }),
      escalateFrom("released"),
      step("seen-by-judgment", { from: "seen-judging", to: "seen",
        needs: [childrenEndedIn(seen.protocol, "settled-yes", thisSeen)] }),
      step("seen-refused", { from: "seen-judging", to: "seen-waiting",
        needs: [childrenEndedIn(seen.protocol, "settled-no", thisSeen)] }),
      step("retry-seen", { from: "seen-waiting", to: "seen-judging", needs: [leadAnswers("RetrySeen")],
        then: judgeSeen(cause.fact), bound: bound({ max: 5, onLimit: lead }) }),
      step("end-at-released-waiting", { from: "seen-waiting", to: "closing",
        needs: [leadAnswers("EndAtReleased")], then: [set(data.endAtReleasedReason, fromAnswer("reason"))] }),
      escalateFrom("seen-waiting"),
      step("to-close", { from: "seen", to: "closing" }),
      step("close", { from: "closing", to: "closed",
        needs: [leadAnswers("Close"), noRegression({ repo, head }), allChildrenEnded],
        then: [set(data.prune, fromAnswer("prune"))] }),
      step("close-despite-regression", { from: "closing", to: "closed",
        needs: [answer([lead, user, chiefOfStaff], leadAnswer, ["CloseDespiteRegression"]),
          authorize.fromField(regressionClass, [acceptRegression, decideAsUser]), allChildrenEnded],
        then: [set(data.regressionMeasure, fromAnswer("measure")), set(data.regressionReason, fromAnswer("reason"))] }),
      escalateFrom("closing"),

      splitPart("split-first-part", "splitting"),
      splitPart("split-part", "parts-open"),
      step("split-done", { from: "parts-open", to: "waiting-parts", needs: [leadAnswers("SplitDone")] }),
      escalateFrom("splitting"),
      escalateFrom("parts-open"),
      step("parts-done", { from: "waiting-parts", to: "closed",
        needs: [leadAnswers("Close"), childrenEndedIn(outcome, "closed", { allowEmpty: false }), allChildrenEnded],
        then: [set(data.prune, fromAnswer("prune"))] }),
      step("parts-abandoned", { from: "waiting-parts", to: "abandoned",
        needs: [leadAnswers("AbandonParts"), allChildrenEnded], then: [set(data.abandonedReason, fromAnswer("reason"))] }),
      escalateFrom("waiting-parts"),
    ],
  });
}
