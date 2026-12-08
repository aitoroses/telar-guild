import {
  FINDING,
  LARGE_DESIGN,
  PROOF_ANSWER,
  PROOF_REF,
  READY_BREAK,
  READY_BREAK_FIXED,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  driveOutcome,
  driveReadingRound,
  driveToBuilding,
  driveToFullReading,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const SCHEMA_DECISION = {
  decision: "Every part reads requests through the typed schema boundary",
  why: "Part one moved validation to the boundary, so later parts must not validate again",
  evidence: [{ kind: "case", id: "part-one-built", title: "Part one Built decisions" }],
} as const;
const WIRING_DECISION = {
  decision: "Runtime wiring keeps the legacy decoder behind a flag until part two closes",
  why: "Rollback needs the old path while part two is open",
  evidence: [],
} as const;

const TEST_FINDINGS = [
  { test: PROOF_REF, kind: "duplicate", reason: "Duplicates the main acceptance proof" },
  { test: PROOF_REF, kind: "forbidden-state", reason: "Asserts an impossible negative state" },
] as const;
const PART_ONE_REVIEW = {
  _tag: "Ready",
  findings: [],
  testFindings: [...TEST_FINDINGS],
  priorResolutions: [],
} as const;

function startDesignSplit(
  id: string,
  title: string,
  stories: readonly [string, ...string[]],
  config: ReturnType<typeof outcomeConfig>,
  project: string,
) {
  const [s0, ...sRest] = stories.map(storyId);
  if (s0 === undefined) throw new Error(`${id}: no stories`);
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [s0, ...sRest],
    origin: { kind: "compiled-from-config", config },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: project,
        data: {
          project,
          title,
          doneWhen: "All split parts closed",
          subtraction: "Remove superseded legacy module",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: project,
    })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...LARGE_DESIGN } },
      {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds_cheap", cheapSeat("$ds"))
    .answer(
      { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("split") },
      { expect: { states: { $ds: "settled-split", $o1: "splitting" } } },
    );
}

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
      { bind: { $rs: bindChild("result-size") }, expect: { states: { $o1: "size-judging" } } },
    )
    .bindSeat("$rs_cheap", cheapSeat("$rs"))
    .answer(
      { case: "$rs", seat: "$rs_cheap", payload: judgeAnswer("split") },
      { expect: { states: { $rs: "settled-split", $o1: "splitting" } } },
    )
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
      "Story 16: design-size one does not satisfy result-size gate when result exceeds 1000 lines",
    stories: ["story-16"],
    config: cfg,
    project: "beta",
    design: LARGE_DESIGN,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-1500", 1500) },
      { bind: { $rs: bindChild("result-size") }, expect: { states: { $o1: "size-judging" } } },
    )
    .bindSeat("$rs_cheap", cheapSeat("$rs"))
    .answer(
      { case: "$rs", seat: "$rs_cheap", payload: judgeAnswer("split") },
      {
        expect: {
          states: { $rs: "settled-split", $o1: "splitting" },
          debts: {
            $o1: {
              lead: {
                shape: "outcome-lead-answer",
                variants: ["Await", "LeadEscalation", "SplitPart"],
              },
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $o1: "splitting" },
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
      "Story 16: changeKind move above 1000 lines skips design-size, proof, and result-size judgments and opens one reviewer reading",
    stories: ["story-16"],
    config: cfg,
    project: "full",
    design: {
      decisions: [],
      summary: "Split monolithic file verbatim into focused submodules",
      removes: "Removes monolithic file after verbatim split",
      plan: [{ title: "Move helpers verbatim into submodules", estLines: 1200 }],
      estimatedLines: 1200,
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
              { match: { kind: "case-opened", protocol: "result-size" }, equals: 0 },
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

  const splitPartAfterP1 = startDesignSplit(
    "guild/story-23-split-part-after-ordering",
    "Story 23: SplitPart after holds dependent part in ordered with zero debts until prerequisite closes",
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
          title: "Part one base refactor",
          doneWhen: "Part one merged and closed",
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
          title: "Part two follow-up on same files",
          doneWhen: "Part two merged and closed",
          after: ["$p1"],
        },
      },
      {
        bind: { $p2: bindChild("outcome") },
        expect: {
          states: { $o1: "parts-open", $p1: "designing", $p2: "ordered" },
          debts: { $p2: {} },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      {
        expect: {
          states: { $o1: "waiting-parts", $p2: "ordered" },
          debts: { $p2: {} },
        },
      },
    );

  const splitPartAfterP1Closing = driveOutcome(splitPartAfterP1, {
    case: "$p1",
    lead: "$lead",
    prefix: "p1",
    project: "beta",
    head: "head-after-p1",
    from: "designing",
    to: "closing",
    prune: "Removed part one legacy",
  }).answer(
    { case: "$p1", seat: "$lead", payload: { _tag: "Close", prune: "Removed part one legacy" } },
    { expect: { states: { $p1: "closed", $p2: "designing" } } },
  );

  const splitPartAfterOrdering = driveOutcome(splitPartAfterP1Closing, {
    case: "$p2",
    lead: "$lead",
    prefix: "p2",
    project: "beta",
    head: "head-after-p2",
    from: "designing",
    to: "closed",
    prune: "Removed part two legacy",
  })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Close", prune: "Ordered split parts closed" },
      },
      { expect: { states: { $o1: "closed" } } },
    )
    .build();

  const orderedChildInvalidAfterRecovery = startDesignSplit(
    "guild/story-23-ordered-child-invalid-after-recovery",
    "Story 23: SplitPart naming parent in after deadlocks ordered until lead abandons the child, unblocking parent AbandonParts",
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
          title: "Deadlocked child referencing parent",
          doneWhen: "Never starts because after names parent",
          after: ["$o1"],
        },
      },
      {
        bind: { $p1: bindChild("outcome") },
        expect: {
          states: { $o1: "parts-open", $p1: "ordered" },
          debts: { $p1: {} },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts", $p1: "ordered" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Blocked while ordered child is still open" },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "waiting-parts", $p1: "ordered" },
        },
      },
    )
    .answer(
      {
        case: "$p1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Invalid after ref named parent case" },
      },
      {
        expect: {
          states: { $p1: "abandoned", $o1: "waiting-parts" },
          data: { $p1: { abandonedReason: "Invalid after ref named parent case" } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Deadlocked split child abandoned" },
      },
      {
        expect: {
          states: { $o1: "abandoned" },
          data: { $o1: { abandonedReason: "Deadlocked split child abandoned" } },
        },
      },
    )
    .build();

  const approvedDesignSizeReopen = storyScenario({
    id: scenarioId("guild/story-16-approved-design-size-reopen"),
    title:
      "Story 16: settled-one design-size is remembered across ReopenDesign unless estimatedLines grows past approvedDesignSize",
    stories: [storyId("story-16")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "full-two",
        data: {
          project: "full-two",
          title: "Large design reopen stability",
          doneWhen: "Approved size persists unless design grows",
          subtraction: "Remove old wire parser",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "full-two" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "full-two",
    })
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          plan: [
            { title: "Slice 1", estLines: 800 },
            { title: "Slice 2", estLines: 700 },
          ],
          estimatedLines: 1500,
        },
      },
      {
        bind: { $ds1: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds1_cheap", cheapSeat("$ds1"))
    .answer(
      { case: "$ds1", seat: "$ds1_cheap", payload: judgeAnswer("one") },
      {
        expect: {
          states: { $ds1: "settled-one", $o1: "shaped" },
          data: { $o1: { approvedDesignSize: 1500 } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          summary: "Revised design staying within approved 1500 lines",
          plan: [
            { title: "Slice 1", estLines: 800 },
            { title: "Slice 2", estLines: 700 },
          ],
          estimatedLines: 1500,
        },
      },
      {
        expect: {
          states: { $o1: "shaped" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "design-size" }, equals: 1 }],
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          summary: "Expanded design strictly above approved 1500 lines",
          plan: [
            { title: "Slice 1", estLines: 900 },
            { title: "Slice 2", estLines: 900 },
          ],
          estimatedLines: 1800,
        },
      },
      {
        bind: { $ds2: bindChild("design-size") },
        expect: {
          states: { $o1: "design-size-judging" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "design-size" }, equals: 2 }],
          },
        },
      },
    )
    .bindSeat("$ds2_cheap", cheapSeat("$ds2"))
    .answer(
      { case: "$ds2", seat: "$ds2_cheap", payload: judgeAnswer("one") },
      {
        expect: {
          states: { $ds2: "settled-one", $o1: "shaped" },
          data: { $o1: { approvedDesignSize: 1800 } },
        },
      },
    )
    .build();

  const splitPartSkipsRecursiveSize = startDesignSplit(
    "guild/story-23-split-part-skips-recursive-size-judgments",
    "Story 23: split child outcome (outcomeTier part) never enters design-size-judging or size-judging",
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
          title: "Flat child slice",
          doneWhen: "Slice shipped directly without recursive split",
          after: [],
        },
      },
      {
        bind: { $p1: bindChild("outcome") },
        expect: {
          states: { $o1: "parts-open", $p1: "designing" },
          data: { $p1: { outcomeTier: "part" } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts" } } },
    )
    .answer(
      {
        case: "$p1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          changeKind: "same-shape",
          estimatedLines: 1200,
        },
      },
      {
        expect: {
          states: { $p1: "shaped" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "design-size" }, equals: 1 }],
          },
        },
      },
    )
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $p1: "building" } } },
    )
    .bindSeat("$p1_builder", { binding: "case", role: "builder", case: "$p1" })
    .answer(
      { case: "$p1", seat: "$p1_builder", payload: buildResult("beta-svc", "head-p1-1200", 1200) },
      {
        bind: { $p1_rev: bindChildOn("$p1", "reading", "reviewer") },
        expect: {
          states: { $p1: "reading", $p1_rev: "reading-reviewer" },
          trail: {
            scope: "all",
            counts: [
              { match: { kind: "case-opened", protocol: "design-size" }, equals: 1 },
              { match: { kind: "case-opened", protocol: "result-size" }, equals: 0 },
            ],
          },
        },
      },
    )
    .build();

  const selectiveRecheckOnReopen = driveToFullReading({
    id: "guild/story-21-selective-recheck-on-reopen",
    title:
      "Story 21: new-shape Round 1 opens 3 readings; Reopen recheck selects reviewer, verifier-and-reviewer, or full",
    stories: ["story-21"],
    config: cfg,
    project: "full-two",
    head: "head-r1",
  })
    .bindSeat("$arch1", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_arch", seat: "$arch1", payload: READY_SHAPE })
    .answer({ case: "$r_ver", seat: "$ver1", payload: READY_PROOF })
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" }, data: { $o1: { readingScope: "reviewer" } } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-two-svc", "head-r2") },
      {
        bind: { $r2_rev: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading", $r2_rev: "reading-reviewer" },
          trail: {
            scope: "step",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 1 }],
          },
        },
      },
    )
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2_rev" })
    .answer({ case: "$r2_rev", seat: "$rev2", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "Reopen",
          decisions: [],
          findings: [FINDING],
          recheck: "verifier-and-reviewer",
        },
      },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { readingScope: "verifier-and-reviewer" } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-two-svc", "head-r3") },
      {
        bind: {
          $r3_ver: bindChild("reading", "verifier"),
          $r3_rev: bindChild("reading", "reviewer"),
        },
        expect: {
          states: { $o1: "reading", $r3_ver: "reading-verifier", $r3_rev: "reading-reviewer" },
          trail: {
            scope: "step",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 2 }],
          },
        },
      },
    )
    .bindSeat("$ver3", { binding: "case", role: "verifier", case: "$r3_ver" })
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3_rev" })
    .answer({ case: "$r3_ver", seat: "$ver3", payload: READY_PROOF })
    .answer({ case: "$r3_rev", seat: "$rev3", payload: READY_BREAK_FIXED })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: "full-two",
        data: {
          project: "full-two",
          title: "Full recheck on reopen",
          doneWhen: "All three readers run again on full recheck",
          subtraction: "Drop legacy codec",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .answer({ case: "$o2", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o2: "proving" } } },
    )
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$vp2", { binding: "case", role: "verifier", case: "$o2" })
    .answer(
      { case: "$o2", seat: "$vp2", payload: PROOF_ANSWER },
      { expect: { states: { $o2: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$b2", payload: buildResult("full-two-svc", "head-o2-r1") },
      {
        bind: {
          $o2_a1: bindChildOn("$o2", "reading", "architect"),
          $o2_v1: bindChildOn("$o2", "reading", "verifier"),
          $o2_r1: bindChildOn("$o2", "reading", "reviewer"),
        },
        expect: { states: { $o2: "reading" } },
      },
    )
    .bindSeat("$s_o2_a1", { binding: "case", role: "architect", case: "$o2_a1" })
    .bindSeat("$s_o2_v1", { binding: "case", role: "verifier", case: "$o2_v1" })
    .bindSeat("$s_o2_r1", { binding: "case", role: "reviewer", case: "$o2_r1" })
    .answer({ case: "$o2_a1", seat: "$s_o2_a1", payload: { _tag: "Reopen", findings: [FINDING] } })
    .answer({ case: "$o2_v1", seat: "$s_o2_v1", payload: READY_PROOF })
    .answer({ case: "$o2_r1", seat: "$s_o2_r1", payload: READY_BREAK })
    .answer(
      {
        case: "$o2",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "full" },
      },
      { expect: { states: { $o2: "building" }, data: { $o2: { readingScope: "full" } } } },
    )
    .answer(
      { case: "$o2", seat: "$b2", payload: buildResult("full-two-svc", "head-o2-r2") },
      {
        bind: {
          $o2_a2: bindChildOn("$o2", "reading", "architect"),
          $o2_v2: bindChildOn("$o2", "reading", "verifier"),
          $o2_r2: bindChildOn("$o2", "reading", "reviewer"),
        },
        expect: {
          states: {
            $o2: "reading",
            $o2_a2: "reading-architect",
            $o2_v2: "reading-verifier",
            $o2_r2: "reading-reviewer",
          },
          trail: {
            scope: "step",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 3 }],
          },
        },
      },
    )
    .build();

  // Story 3: a decision the lead records on the parent reaches every part, including one opened
  // after it, through the part's lineage, and no part holds a copy.
  const PARENT_DECISIONS = [
    { fact: "f-000007", role: "architect", decisions: [] },
    { fact: "f-000035", role: "lead", decisions: [] },
    { fact: "f-000040", role: "lead", decisions: [SCHEMA_DECISION] },
  ];
  const AFTER_PART_TWO = [...PARENT_DECISIONS, { fact: "f-000043", role: "lead", decisions: [] }];
  const leadDecide = startDesignSplit(
    "guild/story-3-lead-decide-reaches-later-part",
    "Story 3: a lead Decide on a split parent reaches a part opened after it",
    ["story-3"],
    cfg,
    "alpha",
  )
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
      { bind: { $p1: bindChild("outcome") }, expect: { states: { $o1: "parts-open" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Decide", decisions: [] } },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/decisions", code: "too-short" }],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Decide", decisions: [SCHEMA_DECISION] } },
      { expect: { states: { $o1: "parts-open" }, data: { $o1: { decisions: PARENT_DECISIONS } } } },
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
      { bind: { $p2: bindChild("outcome") }, expect: { states: { $o1: "parts-open" } } },
    )
    .bindSeat(
      "$builder_p2",
      { binding: "case", role: "builder", case: "$p2" },
      {
        expect: {
          views: {
            $builder_p2: {
              caseData: { $o1: { decisions: AFTER_PART_TWO }, $p2: { decisions: [] } },
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Decide", decisions: [WIRING_DECISION] } },
      {
        expect: {
          states: { $o1: "waiting-parts" },
          views: {
            $builder_p2: {
              caseData: {
                $o1: {
                  decisions: [
                    ...AFTER_PART_TWO,
                    { fact: "f-000051", role: "lead", decisions: [WIRING_DECISION] },
                  ],
                },
              },
            },
          },
        },
      },
    )
    .build();

  return [
    {
      fileName: "63-story-3-lead-decide-reaches-later-part.scenario.json",
      scenario: leadDecide,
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
      scenario: splitPartAfterOrdering,
    },
    {
      fileName: "82-story-23-ordered-child-invalid-after-recovery.scenario.json",
      scenario: orderedChildInvalidAfterRecovery,
    },
    {
      fileName: "83-story-16-approved-design-size-reopen.scenario.json",
      scenario: approvedDesignSizeReopen,
    },
    {
      fileName: "84-story-23-split-part-skips-recursive-size-judgments.scenario.json",
      scenario: splitPartSkipsRecursiveSize,
    },
    {
      fileName: "85-story-21-selective-recheck-on-reopen.scenario.json",
      scenario: selectiveRecheckOnReopen,
    },
  ];
}
