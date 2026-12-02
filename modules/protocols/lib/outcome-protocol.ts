// oxfmt-ignore
import {
  answer, anyOf, authorize, bound, boundReached, casesEnded, cause, childrenEnded, childrenEndedIn,
  fromAnswer, guide, openChild, protocol, protocolRef, set, step, type AnyProtocol, type ArgInput,
  type VariantsOf,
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
import { ESCALATION_PROTOCOL_NAME } from "./conversation.ts";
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
  const { number: compareNumber, string: compareString } = outcomeCompare;
  const { ciGreen, githubMerged, productionSeen, noRegression } = outcomeChecks(options.projection);
  const { ciNotApplicableRepos, mergeNotApplicableRepos, healthNotApplicableRepos } = options.projection;
  const data = outcomeFields(options.projection);
  const { project, title, doneWhen, subtraction, governingDecisions, after, area, round, seenAttempt,
    head, repo, changeKind, estimatedLines, changedLines, sizeLimit, seenBy, readers, regressionClass } = data;
  const escalation = protocolRef(ESCALATION_PROTOCOL_NAME);
  const reading = protocolRef("reading");
  const proof = protocolRef("proof");
  const outcome = protocolRef("outcome");

  const thisReading = { where: { childField: "round", parentField: round }, allowEmpty: false };
  const thisSize = { where: { childField: "subject", parentField: round }, allowEmpty: false };
  const thisSeen = { where: { childField: "subject", parentField: seenAttempt }, allowEmpty: false };
  const readingReady = childrenEndedIn(reading, "ready", thisReading);
  const proofWritten = childrenEndedIn(proof, "written", { allowEmpty: true });
  const allChildrenEnded = childrenEnded({ allowEmpty: true });
  const readersAre = (value: "reviewer" | "full") => compareString({ left: readers, op: "eq", right: value });
  const resultReading = (reader: typeof architect | typeof verifier | typeof reviewer) =>
    openChild(reading, {
      for: reader,
      data: { project, reader: reader.name, round, head, changeKind },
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
  const reopen = projectBound(options.projection.defaultMaxReopenRounds, options.projection.maxReopenRounds);
  const escalations = bound("escalations", projectBound(options.defaultMaxExchanges, options.projectMaxExchanges));
  const splitParts = bound("max-split-parts", { max: 10, onLimit: lead });
  const escalateFrom = <const S extends string>(from: S) =>
    step(`escalate-${from}`, {
      from, to: from, needs: [leadAnswers("LeadEscalation")], bound: escalations,
      then: [openChild(escalation, { for: chiefOfStaff, seatScopeFrom: project, data: {
        kind: "subject", title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
        area: fromAnswer("area"), escalationQuestion: fromAnswer("question"), project, notes: [],
      } })],
    });
  const escalateReopens = openChild(escalation, { for: chiefOfStaff, seatScopeFrom: project, data: {
    kind: "subject", title, doneWhen, area, escalationQuestion: fromAnswer("question"), project, notes: [],
  } });
  const splitPart = (name: string, from: "splitting" | "parts-open") =>
    step(name, {
      from, to: "parts-open", needs: [leadAnswers("SplitPart")], bound: splitParts,
      then: [openChild(outcome, { for: lead, seatScopeFrom: project, data: {
        project, title: fromAnswer("title"), doneWhen: fromAnswer("doneWhen"),
        subtraction, governingDecisions, after: fromAnswer("after"),
      } })],
    });

  const repoCheckNeed = (checkNeed: ReturnType<typeof ciGreen>, naRepos: readonly string[]) => {
    const [firstNaRepo, ...restNaRepos] = naRepos;
    return firstNaRepo === undefined
      ? checkNeed
      : anyOf(
          checkNeed,
          compareString({ left: repo, op: "eq", right: firstNaRepo }),
          ...restNaRepos.map((naRepo) => compareString({ left: repo, op: "eq", right: naRepo })),
        );
  };
  const mergeCiNeed = repoCheckNeed(ciGreen({ repo, head }), ciNotApplicableRepos);
  const mergedNeed = repoCheckNeed(githubMerged({ repo, head }), mergeNotApplicableRepos);
  const closeHealthNeed = repoCheckNeed(noRegression({ repo, head }), healthNotApplicableRepos);

  return protocol("outcome", {
    start: "ordered",
    final: ["closed", "abandoned", "escalation-closed"],
    states: [
      "ordered", "closed", "designing", "design-sizing", "design-size-judging", "shaped", "going", "building", "result-sizing", "size-judging", "result-sized", "reading", "merging", "merge-requested",
      "released", "seen-checking", "seen-judging", "seen-waiting", "seen", "closing",
      "escalated", "escalation-closed", "splitting", "parts-open", "waiting-parts", "abandoned",
    ],
    children: [escalation, reading, proof, seen.protocol, outcome, resultSize.protocol, designSize.protocol],
    data,
    steps: [
      step("start", { from: "ordered", to: "designing", needs: [casesEnded({ field: after })] }),
      step("abandon-ordered", { from: "ordered", to: "abandoned", optional: true,
        needs: [leadAnswers("AbandonParts")], then: [set(data.abandonedReason, fromAnswer("reason"))] }),
      step("design", {
        from: "designing", to: "design-sizing", needs: [answer(architect, designAnswer)],
        then: [set(data.summary, fromAnswer("summary")), set(data.removes, fromAnswer("removes")),
          set(data.plan, fromAnswer("plan")), set(estimatedLines, fromAnswer("estimatedLines")),
          set(changeKind, fromAnswer("changeKind")), set(round, cause.fact)],
      }),
      step("design-fits", { from: "design-sizing", to: "shaped",
        needs: [anyOf(compareNumber({ left: estimatedLines, op: "le", right: sizeLimit }),
          compareString({ left: changeKind, op: "eq", right: "move" }))] }),
      step("design-too-big", { from: "design-sizing", to: "design-size-judging",
        needs: [compareNumber({ left: estimatedLines, op: "gt", right: sizeLimit }),
          compareString({ left: changeKind, op: "ne", right: "move" })],
        then: [openJudgment(designSize, reviewer, data.plan, round, project)] }),
      step("design-one", { from: "design-size-judging", to: "shaped",
        needs: [childrenEndedIn(designSize.protocol, "settled-one", thisSize)] }),
      step("design-split", { from: "design-size-judging", to: "splitting",
        needs: [childrenEndedIn(designSize.protocol, "settled-split", thisSize)] }),
      step("design-reopened", { from: "shaped", to: "designing", needs: [leadAnswers("Reopen")],
        bound: bound("design-reopens", reopen) }),
      step("design-loop-escalation", { from: "shaped", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("design-reopened")], then: [escalateReopens] }),
      step("go", { from: "shaped", to: "going", needs: [leadAnswers("Go"), authorize(go)] }),
      step("build", { from: "going", to: "building", needs: [readersAre("reviewer")] }),
      step("build-with-proof", { from: "going", to: "building", needs: [readersAre("full")],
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
        needs: [anyOf(compareNumber({ left: changedLines, op: "le", right: sizeLimit }),
          compareString({ left: changeKind, op: "eq", right: "move" }))] }),
      step("too-big", { from: "result-sizing", to: "size-judging",
        needs: [compareNumber({ left: changedLines, op: "gt", right: sizeLimit }),
          compareString({ left: changeKind, op: "ne", right: "move" })],
        then: [openJudgment(resultSize, reviewer, head, round, project)] }),
      step("review-as-one", { from: "size-judging", to: "result-sized",
        needs: [childrenEndedIn(resultSize.protocol, "settled-one", thisSize)] }),
      step("split", { from: "size-judging", to: "splitting",
        needs: [childrenEndedIn(resultSize.protocol, "settled-split", thisSize)] }),
      step("open-reviewer-reading", { from: "result-sized", to: "reading",
        needs: [anyOf(readersAre("reviewer"), compareString({ left: changeKind, op: "ne", right: "new-shape" }))] ,
        then: [resultReading(reviewer)] }),
      step("open-full-readings", { from: "result-sized", to: "reading",
        needs: [readersAre("full"), compareString({ left: changeKind, op: "eq", right: "new-shape" })],
        then: [resultReading(architect), resultReading(verifier), resultReading(reviewer)] }),
      step("accept", { from: "reading", to: "merging", needs: [leadAnswers("Accept"), readingReady],
        guide: guide`If the required readings answered Ready with only non-blocking notes, answer Accept; do not spend Reopen on non-blocking polish.` }),
      step("reopen", { from: "reading", to: "building",
        needs: [leadAnswers("Reopen"), childrenEnded({ protocol: reading, ...thisReading })],
        bound: bound("reopens", reopen),
        guide: guide`Reserve Reopen for blocking defects or a Reopen reading; do not spend Reopen on non-blocking polish.` }),
      step("loop-escalation", { from: "reading", to: "escalated",
        needs: [leadAnswers("LoopEscalation"), boundReached("reopen")], then: [escalateReopens] }),
      escalateFrom("reading"),
      step("escalation-ended", { from: "escalated", to: "escalation-closed",
        needs: [childrenEnded({ protocol: escalation, allowEmpty: false })] }),
      step("merge", { from: "merging", to: "merge-requested",
        needs: [leadAnswers("Merge"), mergeCiNeed, readingReady, authorize(merge)],
        guide: guide`On a GitHub repo, run the merge yourself pinned to the reviewed head SHA (e.g. gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>) and record Merge; on a non-GitHub repo, land the reviewed commit on the default branch directly and record Merge. telar only observes github.merged where applicable and does not merge PRs automatically.` }),
      escalateFrom("merging"),
      step("merged", { from: "merge-requested", to: "released", needs: [mergedNeed] }),
      escalateFrom("merge-requested"),

      step("await-seen-check", { from: "released", to: "seen-checking",
        needs: [compareString({ left: seenBy, op: "eq", right: "check" })] }),
      escalateFrom("seen-checking"),
      step("seen-by-check", { from: "seen-checking", to: "seen", needs: [productionSeen({ project, head })] }),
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
        needs: [leadAnswers("Close"), closeHealthNeed, allChildrenEnded],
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
