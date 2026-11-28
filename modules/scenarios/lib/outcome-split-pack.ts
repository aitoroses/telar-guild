import { storyScenario } from "./builder.ts";
import {
  FINDING,
  LARGE_DESIGN,
  PROOF_REF,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  driveToBuilding,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { scenarioId, storyId, type StoryScenarioBuilder } from "./types.ts";

const readyShape = { _tag: "Ready", findings: [] } as const;
const readyProof = { _tag: "Ready", findings: [], ran: [PROOF_REF] } as const;
const readyBreak = { _tag: "Ready", findings: [], testFindings: [] } as const;
const reopenBreak = { _tag: "Reopen", findings: [FINDING], testFindings: [] } as const;
const TEST_FINDINGS = [
  { test: PROOF_REF, kind: "duplicate", reason: "Duplicates the main acceptance proof" },
  { test: PROOF_REF, kind: "forbidden-state", reason: "Asserts an impossible negative state" },
] as const;

type SplitSeats = {
  readonly $lead: "lead";
  readonly $builder: "builder";
  readonly $arch: "architect";
};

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
    origin: { kind: "compiled-from-config", config, installation: "next" },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome-next",
        scope: project,
        data: {
          project,
          title,
          doneWhen: "All split parts closed",
          subtraction: "Remove superseded legacy module",
        },
      },
      { states: { $o1: "designing" } },
    )
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$arch", { binding: "all", role: "architect" })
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

function closePart(
  b: StoryScenarioBuilder<
    { readonly $o1: string; readonly $p1: "outcome-next"; readonly $p2: "outcome-next" },
    SplitSeats
  >,
  project: string,
  head: string,
  checkRegressionBlock: boolean,
) {
  const repo = `${project}-svc`;
  const atClosing = b
    .bindSeat("$pb1", { binding: "case", role: "builder", case: "$p1" })
    .answer({ case: "$p1", seat: "$pb1", payload: { ...SMALL_DESIGN } })
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Go" } },
      { bind: { $pp1: bindChildOn("$p1", "proof") } },
    )
    .bindSeat("$pvp1", { binding: "case", role: "verifier", case: "$pp1" })
    .answer({ case: "$pp1", seat: "$pvp1", payload: { scenarios: [PROOF_REF] } })
    .answer(
      { case: "$p1", seat: "$pb1", payload: buildResult(repo, head) },
      {
        bind: {
          $p1_a: bindChildOn("$p1", "reading", "architect"),
          $p1_v: bindChildOn("$p1", "reading", "verifier"),
          $p1_r: bindChildOn("$p1", "reading", "reviewer"),
        },
      },
    )
    .bindSeat("$pv1", { binding: "case", role: "verifier", case: "$p1_v" })
    .bindSeat("$pr1", { binding: "case", role: "reviewer", case: "$p1_r" })
    .answer({ case: "$p1_a", seat: "$arch", payload: readyShape })
    .answer({ case: "$p1_v", seat: "$pv1", payload: readyProof })
    .answer({
      case: "$p1_r",
      seat: "$pr1",
      payload: { _tag: "Ready", findings: [], testFindings: [...TEST_FINDINGS] },
    })
    .answer({ case: "$p1", seat: "$lead", payload: { _tag: "Accept" } })
    .worldEvent({ kind: "check", check: "ci.green", args: { repo, head }, ok: true })
    .answer({ case: "$p1", seat: "$lead", payload: { _tag: "Merge" } })
    .worldEvent({ kind: "check", check: "production.seen", args: { project, head }, ok: true });
  const checked = checkRegressionBlock
    ? atClosing
        .worldEvent({
          kind: "check",
          check: "health.no-regression",
          args: { repo, head },
          ok: false,
        })
        .answer(
          {
            case: "$p1",
            seat: "$lead",
            payload: { _tag: "Close", prune: "Removed part one legacy" },
          },
          {
            expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $p1: "closing" } },
          },
        )
    : atClosing;
  return checked
    .worldEvent({ kind: "check", check: "health.no-regression", args: { repo, head }, ok: true })
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Close", prune: "Removed part one legacy" } },
      { expect: { states: { $p1: "closed" } } },
    );
}

export function buildOutcomeSplitScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "alpha", overrides: { requireDesignReview: true } },
    { id: "beta", overrides: { requireDesignReview: false } },
    { id: "tight", overrides: { requireDesignReview: false, maxReopenRounds: 1 } },
  ]);

  const splitPartsEnd = closePart(
    driveToBuilding({
      id: "guild/story-23-split-parts-end",
      title:
        "Story 23: split opens outcome-next parts, part close requires no regression, parts-done closes parent",
      stories: ["story-23"],
      config: cfg,
      project: "beta",
      designReview: false,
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
          bind: { $p1: bindChild("outcome-next") },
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
          bind: { $p2: bindChild("outcome-next") },
          expect: { states: { $o1: "parts-open", $p2: "designing" } },
        },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
        { expect: { states: { $o1: "waiting-parts" } } },
      ),
    "beta",
    "head-p1",
    true,
  )
    .bindSeat("$pb2", { binding: "case", role: "builder", case: "$p2" })
    .answer({ case: "$p2", seat: "$pb2", payload: { ...SMALL_DESIGN } })
    .answer(
      { case: "$p2", seat: "$lead", payload: { _tag: "Go" } },
      { bind: { $pp2: bindChildOn("$p2", "proof") } },
    )
    .bindSeat("$pvp2", { binding: "case", role: "verifier", case: "$pp2" })
    .answer({ case: "$pp2", seat: "$pvp2", payload: { scenarios: [PROOF_REF] } })
    .answer(
      { case: "$p2", seat: "$pb2", payload: buildResult("beta-svc", "head-p2") },
      {
        bind: {
          $p2_a: bindChildOn("$p2", "reading", "architect"),
          $p2_v: bindChildOn("$p2", "reading", "verifier"),
          $p2_r: bindChildOn("$p2", "reading", "reviewer"),
        },
      },
    )
    .bindSeat("$pv2", { binding: "case", role: "verifier", case: "$p2_v" })
    .bindSeat("$pr2", { binding: "case", role: "reviewer", case: "$p2_r" })
    .answer({ case: "$p2_a", seat: "$arch", payload: readyShape })
    .answer({ case: "$p2_v", seat: "$pv2", payload: readyProof })
    .answer({ case: "$p2_r", seat: "$pr2", payload: readyBreak })
    .answer({ case: "$p2", seat: "$lead", payload: { _tag: "Accept" } })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "beta-svc", head: "head-p2" },
      ok: true,
    })
    .answer({ case: "$p2", seat: "$lead", payload: { _tag: "Merge" } })
    .worldEvent({
      kind: "check",
      check: "production.seen",
      args: { project: "beta", head: "head-p2" },
      ok: true,
    })
    .worldEvent({
      kind: "check",
      check: "health.no-regression",
      args: { repo: "beta-svc", head: "head-p2" },
      ok: true,
    })
    .answer(
      { case: "$p2", seat: "$lead", payload: { _tag: "Close", prune: "Removed part two legacy" } },
      { expect: { states: { $p2: "closed" } } },
    )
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
    designReview: false,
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

  const cancelledPart = closePart(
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
        { bind: { $p1: bindChild("outcome-next") } },
      )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "SplitPart", title: "Part two", doneWhen: "Part two closed" },
        },
        { bind: { $p2: bindChild("outcome-next") } },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
        { expect: { states: { $o1: "waiting-parts" } } },
      ),
    "beta",
    "head-c1",
    false,
  )
    .cancel({ case: "$p2", reason: "Part two superseded" }, { phases: { $p2: "cancelled" } })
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

  const escalatedPartNotDone = startDesignSplit(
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
      { bind: { $p1: bindChild("outcome-next") } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts" } } },
    )
    .bindSeat("$pb1", { binding: "case", role: "builder", case: "$p1" })
    .answer({ case: "$p1", seat: "$pb1", payload: { ...SMALL_DESIGN } })
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Go" } },
      { bind: { $pp1: bindChildOn("$p1", "proof") } },
    )
    .bindSeat("$pvp1", { binding: "case", role: "verifier", case: "$pp1" })
    .answer({ case: "$pp1", seat: "$pvp1", payload: { scenarios: [PROOF_REF] } })
    .answer(
      { case: "$p1", seat: "$pb1", payload: buildResult("tight-svc", "head-t1") },
      {
        bind: {
          $t1_a: bindChildOn("$p1", "reading", "architect"),
          $t1_v: bindChildOn("$p1", "reading", "verifier"),
          $t1_r: bindChildOn("$p1", "reading", "reviewer"),
        },
      },
    )
    .bindSeat("$tv1", { binding: "case", role: "verifier", case: "$t1_v" })
    .bindSeat("$tr1", { binding: "case", role: "reviewer", case: "$t1_r" })
    .answer({ case: "$t1_a", seat: "$arch", payload: readyShape })
    .answer({ case: "$t1_v", seat: "$tv1", payload: readyProof })
    .answer({ case: "$t1_r", seat: "$tr1", payload: reopenBreak })
    .answer({ case: "$p1", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } })
    .answer(
      { case: "$p1", seat: "$pb1", payload: buildResult("tight-svc", "head-t2") },
      {
        bind: {
          $t2_a: bindChildOn("$p1", "reading", "architect"),
          $t2_v: bindChildOn("$p1", "reading", "verifier"),
          $t2_r: bindChildOn("$p1", "reading", "reviewer"),
        },
      },
    )
    .bindSeat("$tv2", { binding: "case", role: "verifier", case: "$t2_v" })
    .bindSeat("$tr2", { binding: "case", role: "reviewer", case: "$t2_r" })
    .answer({ case: "$t2_a", seat: "$arch", payload: readyShape })
    .answer({ case: "$t2_v", seat: "$tv2", payload: readyProof })
    .answer({ case: "$t2_r", seat: "$tr2", payload: reopenBreak })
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

  const designReopen = storyScenario({
    id: scenarioId("guild/story-16-architect-design-reopen"),
    title:
      "Story 16: architect reopen in design-review returns outcome to designing for a second design",
    stories: [storyId("story-16")],
    origin: { kind: "compiled-from-config", config: cfg, installation: "next" },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome-next",
        scope: "alpha",
        data: {
          project: "alpha",
          title: "Design reopen check",
          doneWhen: "Shaped cleanly",
          subtraction: "Remove old router",
        },
      },
      { states: { $o1: "designing" } },
    )
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: "alpha" })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$arch", { binding: "all", role: "architect" })
    .answer(
      { case: "$o1", seat: "$builder", payload: { ...SMALL_DESIGN } },
      {
        bind: { $dr1: bindChild("reading", "architect") },
        expect: { states: { $o1: "design-review" } },
      },
    )
    .answer(
      { case: "$dr1", seat: "$arch", payload: { _tag: "Reopen", findings: [FINDING] } },
      { expect: { states: { $dr1: "reopen", $o1: "design-review" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: { ...SMALL_DESIGN, summary: "Revised typed table design" },
      },
      {
        bind: { $dr2: bindChild("reading", "architect") },
        expect: { states: { $o1: "design-review" } },
      },
    )
    .answer(
      { case: "$dr2", seat: "$arch", payload: readyShape },
      { expect: { states: { $dr2: "ready", $o1: "shaped" } } },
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
      designReview: false,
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
