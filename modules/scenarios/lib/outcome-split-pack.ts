import {
  FINDING,
  LARGE_DESIGN,
  PROOF_REF,
  READY_SHAPE,
  REOPEN_BREAK,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  driveOutcome,
  driveReadingRound,
  driveToBuilding,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const TEST_FINDINGS = [
  { test: PROOF_REF, kind: "duplicate", reason: "Duplicates the main acceptance proof" },
  { test: PROOF_REF, kind: "forbidden-state", reason: "Asserts an impossible negative state" },
] as const;
const PART_ONE_REVIEW = { _tag: "Ready", findings: [], testFindings: [...TEST_FINDINGS] } as const;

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
    .bindSeat("$lead", { binding: "field", role: "lead", field: "scope", value: project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$builder", payload: { ...LARGE_DESIGN } },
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
    { id: "beta" },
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
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$proof" })
    .answer({ case: "$proof", seat: "$ver_proof", payload: { scenarios: [PROOF_REF] } })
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
          title: "Part one schema boundary",
          doneWhen: "Part one closed",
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
          title: "Part two runtime wiring",
          doneWhen: "Part two closed",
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
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$proof" })
    .answer({ case: "$proof", seat: "$ver_proof", payload: { scenarios: [PROOF_REF] } })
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
              lead: { shape: "outcome-lead-answer", variants: ["LeadEscalation", "SplitPart"] },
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
          payload: { _tag: "SplitPart", title: "Part one", doneWhen: "Part one closed" },
        },
        { bind: { $p1: bindChild("outcome") } },
      )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "SplitPart", title: "Part two", doneWhen: "Part two closed" },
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
          payload: { _tag: "SplitPart", title: "Tight part", doneWhen: "Closed cleanly" },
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
    reviewerPayload: REOPEN_BREAK,
  })
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
      { expect: { result: { ok: false, code: "BOUND_REACHED" } } },
    )
    .answer(
      {
        case: "$p1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Needs redesign" },
      },
      {
        bind: { $esc: bindChildOn("$p1", "conversation") },
        expect: { states: { $p1: "escalated" } },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$esc", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Rescoped" } },
      { expect: { states: { $esc: "closed", $p1: "escalation-closed" } } },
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
    id: scenarioId("guild/story-16-architect-design-reopen"),
    title: "Architect reopens a design that wrongly declares no shape change",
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
    .bindSeat("$lead", { binding: "field", role: "lead", field: "scope", value: "alpha" })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          ...SMALL_DESIGN,
          summary: "Require the route parameter in the request",
          changesShape: false,
        },
      },
      {
        bind: { $dr1: bindChild("reading", "architect") },
        expect: { states: { $o1: "design-review" } },
      },
    )
    .bindSeat(
      "$arch_dr1",
      { binding: "case", role: "architect", case: "$dr1" },
      { expect: { views: { $arch_dr1: { caseData: { $o1: { changesShape: false } } } } } },
    )
    .answer(
      {
        case: "$dr1",
        seat: "$arch_dr1",
        payload: { _tag: "Reopen", findings: [wrongDeclaration] },
      },
      { expect: { states: { $dr1: "reopen", $o1: "design-review" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $o1: "design-review" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Reopen", findings: [wrongDeclaration] } },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: { ...SMALL_DESIGN, summary: "Require the route parameter in the request" },
      },
      {
        bind: { $dr2: bindChild("reading", "architect") },
        expect: { states: { $o1: "design-review" } },
      },
    )
    .bindSeat(
      "$arch_dr2",
      { binding: "case", role: "architect", case: "$dr2" },
      { expect: { views: { $arch_dr2: { caseData: { $o1: { changesShape: true } } } } } },
    )
    .answer(
      { case: "$dr2", seat: "$arch_dr2", payload: READY_SHAPE },
      { expect: { states: { $dr2: "ready", $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  const sizeBoundary = (lines: number) =>
    driveToReading({
      id: `guild/story-16-size-boundary-${lines}`,
      title: `Story 16: a ${lines}-line design and result ${lines > 1000 ? "open" : "skip"} size judgments`,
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

  return [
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
  ];
}
