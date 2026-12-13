import {
  FINDING,
  LARGE_DESIGN,
  READY_BREAK,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  SIZE_REFERENCE,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  driveOutcome,
  driveReadingRound,
  driveToBuilding,
  driveToReading,
  outcomeConfig,
  prodSizeOk,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { PART_ONE_REVIEW, startDesignSplit } from "./outcome-split-helpers.ts";
import { buildOutcomeSplitRecheckScenarios } from "./outcome-split-recheck-pack.ts";
import { buildOutcomeSplitReplaceScenarios } from "./outcome-split-replace-pack.ts";

export function buildOutcomeSplitScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "alpha" },
    { id: "beta", measureCommand: ["just", "measure"] },
    { id: "full", overrides: { readers: "full" } },
    { id: "full-two", overrides: { readers: "full", maxReopenRounds: 2 } },
    { id: "tight", overrides: { maxReopenRounds: 1 } },
  ]);

  const splitPartsOpen = driveToBuilding({
    id: "guild/story-23-split-parts-end",
    title:
      "Story 23: split opens outcome parts, part close requires no regression, parts-done closes parent",
    stories: ["story-23"],
    config: cfg,
    project: "beta",
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-big", 1500) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("beta-svc", "head-big", 1000, false), {
      expect: { states: { $o1: "size-refused" } },
    })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part one schema boundary",
          doneWhen: "Part one closed",
          after: [],
        },
      },
      {
        bind: { $p1: bindChild("outcome") },
        expect: { states: { $o1: "parts-open", $p1: "designing" } },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part two runtime wiring",
          doneWhen: "Part two closed",
          after: [],
        },
      },
      {
        bind: { $p2: bindChild("outcome") },
        expect: { states: { $o1: "parts-open", $p2: "designing" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts" } } },
    );

  const splitPartsP1 = driveOutcome(splitPartsOpen, {
    case: "$p1",
    lead: "$lead",
    prefix: "p1",
    project: "beta",
    head: "head-p1",
    from: "designing",
    to: "closed",
    reviewerPayload: PART_ONE_REVIEW,
    checkRegressionBlock: true,
    prune: "Removed part one legacy",
  });

  const splitPartsEnd = driveOutcome(splitPartsP1, {
    case: "$p2",
    lead: "$lead",
    prefix: "p2",
    project: "beta",
    head: "head-p2",
    from: "designing",
    to: "closed",
    prune: "Removed part two legacy",
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Both split parts closed" } },
      { expect: { states: { $o1: "closed" } } },
    )
    .build();

  const designOneResultSplit = driveToBuilding({
    id: "guild/story-16-design-one-result-split",
    title:
      "Story 16: design-size one does not bypass result.prod-size refusal when result exceeds 1000 lines",
    stories: ["story-16"],
    config: cfg,
    project: "beta",
    design: LARGE_DESIGN,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-1500", 1500) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("beta-svc", "head-1500", 1200, false), {
      expect: {
        states: { $o1: "size-refused" },
        debts: {
          $o1: {
            lead: {
              shape: "outcome-lead-answer",
              variants: ["LeadEscalation", "Reopen", "RetrySize", "SplitPart", "Stop"],
            },
          },
        },
      },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $o1: "size-refused" },
        },
      },
    )
    .build();

  const cancelledPart = driveOutcome(
    startDesignSplit(
      "guild/story-23-cancelled-part",
      "Story 23: cancelled split part blocks parts-done and ends parent in abandoned via AbandonParts",
      ["story-23"],
      cfg,
      "beta",
    )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: {
            _tag: "SplitPart",
            decisions: [],
            title: "Part one",
            doneWhen: "Part one closed",
            after: [],
          },
        },
        { bind: { $p1: bindChild("outcome") } },
      )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: {
            _tag: "SplitPart",
            decisions: [],
            title: "Part two",
            doneWhen: "Part two closed",
            after: [],
          },
        },
        { bind: { $p2: bindChild("outcome") } },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
        { expect: { states: { $o1: "waiting-parts" } } },
      ),
    {
      case: "$p1",
      lead: "$lead",
      prefix: "p1",
      project: "beta",
      head: "head-c1",
      from: "designing",
      to: "closed",
      reviewerPayload: PART_ONE_REVIEW,
      prune: "Removed part one legacy",
    },
  )
    .cancel(
      { case: "$p2", reason: "Part two superseded" },
      { expect: { phases: { $p2: "cancelled" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Cannot close" } },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "waiting-parts" },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Part two was cancelled" },
      },
      {
        expect: {
          states: { $o1: "abandoned" },
          data: { $o1: { abandonedReason: "Part two was cancelled" } },
        },
      },
    )
    .build();

  const tightPartBuilt = driveOutcome(
    startDesignSplit(
      "guild/story-23-escalated-part-is-not-done",
      "Story 23: a split part ending in escalation-closed does not satisfy parts-done",
      ["story-23"],
      cfg,
      "tight",
    )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: {
            _tag: "SplitPart",
            decisions: [],
            title: "Tight part",
            doneWhen: "Closed cleanly",
            after: [],
          },
        },
        { bind: { $p1: bindChild("outcome") } },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
        { expect: { states: { $o1: "waiting-parts" } } },
      )
      .bindSeat("$pb1", { binding: "case", role: "builder", case: "$p1" }),
    {
      case: "$p1",
      lead: "$lead",
      builder: "$pb1",
      prefix: "p1",
      project: "tight",
      head: "head-t1",
      from: "designing",
      to: "building",
    },
  );
  const tightPartRound1 = driveReadingRound(tightPartBuilt, {
    case: "$p1",
    lead: "$lead",
    builder: "$pb1",
    prefix: "t1",
    repo: "tight-svc",
    head: "head-t1",
    reviewerPayload: REOPEN_BREAK,
    afterReading: "reopen",
  });
  const escalatedPartNotDone = driveReadingRound(tightPartRound1, {
    case: "$p1",
    lead: "$lead",
    builder: "$pb1",
    prefix: "t2",
    repo: "tight-svc",
    head: "head-t2",
    reviewerPayload: REOPEN_BREAK_STILL_OPEN,
  })
    .answer(
      {
        case: "$p1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { result: { ok: false, code: "BOUND_REACHED" } } },
    )
    .answer(
      {
        case: "$p1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Needs redesign" },
      },
      {
        bind: { $esc: bindChildOn("$p1", "escalation") },
        expect: { states: { $p1: "escalated" } },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$esc", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Rescoped" } },
      { expect: { states: { $esc: "closed", $p1: "escalated" } } },
    )
    .answer(
      { case: "$p1", seat: "$cos", payload: { _tag: "EndEscalation", reason: "Rescoped" } },
      { expect: { states: { $p1: "escalation-closed" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Should fail" } },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "waiting-parts" },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Part ended via escalation" },
      },
      { expect: { states: { $o1: "abandoned" } } },
    )
    .build();

  const wrongDeclaration = {
    title: "Design changes a contract",
    detail: "The proposed route requires a new request field, so the request contract changes.",
    evidence: [],
  };
  const designReopen = storyScenario({
    id: scenarioId("guild/story-16-lead-design-reopen"),
    title: "The lead reopens an architect's design that wrongly declares no shape change",
    stories: [storyId("story-16")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "alpha",
        data: {
          project: "alpha",
          title: "Design reopen check",
          doneWhen: "Shaped cleanly",
          subtraction: "Remove old router",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "alpha" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "alpha",
    })
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...SMALL_DESIGN,
          summary: "Require the route parameter in the request",
          changeKind: "same-shape",
        },
      },
      {
        expect: {
          states: { $o1: "shaped" },
          views: { $lead: { caseData: { $o1: { changeKind: "same-shape" } } } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [wrongDeclaration] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...SMALL_DESIGN,
          summary: "Require the route parameter in the request",
        },
      },
      {
        expect: {
          states: { $o1: "shaped" },
          views: { $lead: { caseData: { $o1: { changeKind: "new-shape" } } } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  const sizeBoundary = (lines: number) =>
    driveToReading({
      id: `guild/story-16-size-boundary-${lines}`,
      title: `Story 16: a ${lines}-line design ${lines > 1000 ? "opens" : "skips"} a size judgment and a ${lines}-line result fits it`,
      stories: ["story-16"],
      config: cfg,
      project: "beta",
      design: {
        ...SMALL_DESIGN,
        plan: [{ title: "One change", estLines: lines }],
        estimatedLines: lines,
      },
      resultLines: lines,
    }).build();

  const escalationCloseUnblocksSplitParent = driveOutcome(
    startDesignSplit(
      "guild/story-23-escalation-close-unblocks-split-parent",
      "Story 23: chief-of-staff CloseRequest on a split-parent escalation notifies lead, closes escalation, and unblocks parts-done",
      ["story-23"],
      cfg,
      "beta",
    )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: {
            _tag: "SplitPart",
            decisions: [],
            title: "Single split part",
            doneWhen: "Part closed",
            after: [],
          },
        },
        { bind: { $p1: bindChild("outcome") }, expect: { states: { $p1: "designing" } } },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
        { expect: { states: { $o1: "waiting-parts" } } },
      )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: {
            _tag: "LeadEscalation",
            title: "Keep part scope minimal?",
            doneWhen: "Chief of staff decides",
            area: "beta",
            question: "Should part one stay strictly scoped?",
          },
        },
        {
          bind: { $esc: bindChild("escalation") },
          expect: { states: { $o1: "waiting-parts", $esc: "talking" } },
        },
      )
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .answer(
        {
          case: "$esc",
          seat: "$cos",
          payload: { _tag: "CloseRequest", reason: "Yes, keep part one strictly scoped." },
        },
        {
          bind: {
            $answered: { kind: "message", messageKind: "conversation-answered", case: "$esc" },
          },
          expect: {
            states: { $esc: "closed", $o1: "waiting-parts" },
            trail: {
              scope: "step",
              contains: [
                {
                  kind: "message-recorded",
                  case_id: "$esc",
                  message_kind: "conversation-answered",
                  to_role: "lead",
                  rendered: "Keep part scope minimal?: Yes, keep part one strictly scoped.",
                },
                { kind: "message-delivered", message: "$answered", seat_id: "$lead", attempt: 1 },
              ],
            },
          },
        },
      ),
    {
      case: "$p1",
      lead: "$lead",
      prefix: "p1",
      project: "beta",
      head: "head-esc-p1",
      from: "designing",
      to: "closed",
      prune: "Removed legacy module",
    },
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Split parent closed" } },
      { expect: { states: { $o1: "closed" } } },
    )
    .build();

  const moveSkipsSizeJudgments = driveToBuilding({
    id: "guild/story-16-move-skips-size-judgments",
    title:
      "Story 16: changeKind move above 1000 lines skips design-size, proof, and result.prod-size and opens one reviewer reading",
    stories: ["story-16"],
    config: cfg,
    project: "full",
    design: {
      decisions: [],
      summary: "Split monolithic file verbatim into focused submodules",
      removes: "Removes monolithic file after verbatim split",
      plan: [{ title: "Move helpers verbatim into submodules", estLines: 1200 }],
      estimatedLines: 1200,
      sizeReference: SIZE_REFERENCE,
      changeKind: "move",
      invariants: ["Every moved line keeps its behavior"],
      outOfScope: [],
    },
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-move-1200", 1200) },
      {
        bind: { $r_rev: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading", $r_rev: "reading-reviewer" },
          data: { $r_rev: { changeKind: "move" } },
          trail: {
            scope: "all",
            counts: [
              { match: { kind: "case-opened", protocol: "design-size" }, equals: 0 },
              { match: { kind: "case-opened", protocol: "reading" }, equals: 1 },
            ],
          },
        },
      },
    )
    .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      { case: "$r_rev", seat: "$rev", payload: READY_BREAK },
      {
        expect: {
          states: { $r_rev: "ready" },
          views: { $rev: { caseData: { $r_rev: { changeKind: "move" } } } },
        },
      },
    )
    .build();

  const sameShapeStillJudgesSize = storyScenario({
    id: scenarioId("guild/story-16-same-shape-still-judges-size"),
    title: "Story 16: changeKind same-shape above 1000 lines still enters design-size-judging",
    stories: [storyId("story-16")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "beta",
        data: {
          project: "beta",
          title: "Large same-shape design",
          doneWhen: "Design sized",
          subtraction: "Remove old handler body",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "beta",
    })
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: { _tag: "Design", ...LARGE_DESIGN, changeKind: "same-shape" },
      },
      {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .build();

  const recheck = buildOutcomeSplitRecheckScenarios(cfg);
  return [
    {
      fileName: "63-story-3-lead-decide-reaches-later-part.scenario.json",
      scenario: recheck.leadDecide,
    },
    { fileName: "43-story-23-split-parts-end.scenario.json", scenario: splitPartsEnd },
    {
      fileName: "44-story-16-design-one-result-split.scenario.json",
      scenario: designOneResultSplit,
    },
    { fileName: "45-story-23-cancelled-part.scenario.json", scenario: cancelledPart },
    {
      fileName: "46-story-23-escalated-part-is-not-done.scenario.json",
      scenario: escalatedPartNotDone,
    },
    { fileName: "47-story-16-architect-design-reopen.scenario.json", scenario: designReopen },
    { fileName: "49-story-16-size-boundary-1000.scenario.json", scenario: sizeBoundary(1000) },
    { fileName: "50-story-16-size-boundary-1001.scenario.json", scenario: sizeBoundary(1001) },
    {
      fileName: "78-story-23-escalation-close-unblocks-split-parent.scenario.json",
      scenario: escalationCloseUnblocksSplitParent,
    },
    {
      fileName: "79-story-16-move-skips-size-judgments.scenario.json",
      scenario: moveSkipsSizeJudgments,
    },
    {
      fileName: "80-story-16-same-shape-still-judges-size.scenario.json",
      scenario: sameShapeStillJudgesSize,
    },
    {
      fileName: "81-story-23-split-part-after-ordering.scenario.json",
      scenario: recheck.splitPartAfterOrdering,
    },
    {
      fileName: "82-story-23-ordered-child-invalid-after-recovery.scenario.json",
      scenario: recheck.orderedChildInvalidAfterRecovery,
    },
    {
      fileName: "83-story-16-approved-design-size-reopen.scenario.json",
      scenario: recheck.approvedDesignSizeReopen,
    },
    {
      fileName: "84-story-23-split-part-skips-recursive-size-judgments.scenario.json",
      scenario: recheck.splitPartSkipsRecursiveSize,
    },
    {
      fileName: "85-story-21-selective-recheck-on-reopen.scenario.json",
      scenario: recheck.selectiveRecheckOnReopen,
    },
    ...buildOutcomeSplitReplaceScenarios(cfg),
  ];
}
