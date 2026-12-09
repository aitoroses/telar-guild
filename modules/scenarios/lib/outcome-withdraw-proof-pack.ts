import {
  DESIGN_SIZE_EVIDENCE,
  LARGE_DESIGN,
  SMALL_DESIGN,
  bindChild,
  cheapSeat,
  driveToBuilding,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "the chief of staff can withdraw an outcome before building", written from
// its doneWhen, invariants and outOfScope alone. The chief of staff withdraws an open outcome from
// ordered, designing or shaped with a reason: the case ends withdrawn with the reason recorded in
// abandonedReason, its open children end with it, and the design seat's debt disappears. From
// building on, Withdraw is refused and the escalation path is unchanged.

const cfg = outcomeConfig([{ id: "beta" }]);
const PROJECT = "beta";
const REASON = "Ordered from a misreading, nobody wants this work";
const withdraw = (reason: string = REASON) => ({ _tag: "Withdraw", reason }) as const;
const outcomeData = (title: string, extra: Record<string, unknown> = {}) => ({
  project: PROJECT,
  title,
  doneWhen: "Checks green and observed",
  subtraction: "Remove superseded code path",
  ...extra,
});

const base = (id: string, title: string, stories: readonly [string, ...string[]]) => {
  const [s0, ...sRest] = stories.map(storyId);
  if (s0 === undefined) throw new Error(`${id}: no stories`);
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [s0, ...sRest],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      { protocol: "outcome", scope: PROJECT, data: outcomeData("Outcome ordered by mistake") },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" });
};

const split = (title: string, after: readonly string[]) =>
  ({
    _tag: "SplitPart",
    decisions: [],
    title,
    doneWhen: `${title} merged and closed`,
    after,
  }) as const;

/** $p1 is designing and $p2 is held in ordered until $p1 ends. */
const withHeldPart = (id: string, title: string, stories: readonly [string, ...string[]]) =>
  base(id, title, stories)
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
    .bindSeat("$ds_cheap", cheapSeat("$ds"))
    .answer(
      { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("split", DESIGN_SIZE_EVIDENCE) },
      { expect: { states: { $o1: "splitting" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: split("Part one base refactor", []) },
      { bind: { $p1: bindChild("outcome") }, expect: { states: { $p1: "designing" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: split("Part two follow-up", ["$p1"]) },
      {
        bind: { $p2: bindChild("outcome") },
        expect: { states: { $p1: "designing", $p2: "ordered" } },
      },
    );

export function buildOutcomeWithdrawProofScenarios(): readonly NamedScenarioFile[] {
  const fromDesigning = base(
    "guild/story-12-withdraw-from-designing-clears-the-architect-debt",
    "Story 12: the chief of staff withdraws an outcome from designing with a reason, the case ends withdrawn and the architect debt is gone",
    ["story-12"],
  )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw("") },
      { expect: { result: { ok: false }, states: { $o1: "designing" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          data: { $o1: { abandonedReason: REASON } },
          debts: { $o1: {} },
          seatDebts: { $architect: [] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { result: { ok: false }, states: { $o1: "withdrawn" } } },
    )
    .build();

  const fromOrdered = withHeldPart(
    "guild/story-23-withdraw-from-ordered-ends-the-held-part",
    "Story 23: the chief of staff withdraws an outcome held in ordered behind an unfinished prerequisite and it ends withdrawn without a design",
    ["story-23"],
  )
    .answer(
      { case: "$p2", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $p1: "designing", $p2: "withdrawn" },
          data: { $p2: { abandonedReason: REASON } },
        },
      },
    )
    .build();

  const unblocksWaiter = withHeldPart(
    "guild/story-23-withdrawn-prerequisite-unblocks-the-waiting-outcome",
    "Story 23: a withdrawn prerequisite counts as ended, so the outcome waiting on it in ordered moves to designing",
    ["story-23"],
  )
    .answer(
      { case: "$p1", seat: "$cos", payload: withdraw() },
      { expect: { states: { $p1: "withdrawn", $p2: "designing" } } },
    )
    .build();

  const fromShaped = base(
    "guild/story-12-withdraw-from-shaped-ends-its-open-escalation",
    "Story 12: withdrawing a shaped outcome that has an open escalation ends both and leaves no debt on the lead or the chief of staff",
    ["story-12"],
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Is this order wanted",
          doneWhen: "The chief of staff says whether to proceed",
          area: PROJECT,
          question: "The order may have been a misreading",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "shaped", $esc: "talking" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          phases: { $esc: "cancelled" },
          data: { $o1: { abandonedReason: REASON } },
          seatDebts: { $lead: [], $architect: [] },
        },
      },
    )
    .build();

  const refusedFromBuilding = driveToBuilding({
    id: "guild/story-12-withdraw-is-refused-from-building",
    title:
      "Story 12: from building on, Withdraw is refused and the outcome keeps the existing escalation path",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .open(
      "$o2",
      { protocol: "outcome", scope: PROJECT, data: outcomeData("Ordered by mistake") },
      { expect: { states: { $o2: "designing" } } },
    )
    .answer(
      { case: "$o2", seat: "$cos", payload: withdraw() },
      { expect: { states: { $o2: "withdrawn" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      { expect: { result: { ok: false }, states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Stop", question: "Is this still wanted" } },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      { expect: { result: { ok: false }, states: { $o1: "escalated" } } },
    )
    .build();

  return [
    { fileName: "601-story-12-withdraw-from-designing.scenario.json", scenario: fromDesigning },
    { fileName: "602-story-23-withdraw-from-ordered.scenario.json", scenario: fromOrdered },
    { fileName: "603-story-23-withdraw-unblocks-waiter.scenario.json", scenario: unblocksWaiter },
    { fileName: "604-story-12-withdraw-from-shaped.scenario.json", scenario: fromShaped },
    {
      fileName: "605-story-12-withdraw-refused-from-building.scenario.json",
      scenario: refusedFromBuilding,
    },
  ];
}
