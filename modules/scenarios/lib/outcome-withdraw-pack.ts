import {
  FINDING,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  driveToBuilding,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Scenarios for ADR 0107 invariants beyond the verifier's five proof scenarios:
// 1. Withdrawing an outcome from designing cancels an open consult in asked (and clears all debts),
//    and neither chief-of-staff nor user owes a waiting debt before withdrawal.
// 2. User withdrawing a shaped outcome with an awaiting escalation cancels the escalation and
//    unblocks a builder Await-ing the withdrawn outcome.
// 3. Withdrawing a shaped outcome whose escalation ordered an independent outcome (even on another
//    project) pauses in withdrawing so the independent outcome stays open, then finishes withdrawn
//    and unblocks waiters once that escalation closes after the independent outcome ends.

const cfg = outcomeConfig([{ id: "beta" }, { id: "alpha" }]);
const PROJECT = "beta";
const OTHER_PROJECT = "alpha";
const REASON = "Work superseded before building";
const withdraw = (reason: string = REASON) => ({ _tag: "Withdraw", reason }) as const;
const ASK = {
  _tag: "Ask",
  questions: [
    {
      id: "q1",
      prompt: "Keep old flag or drop it?",
      options: [{ label: "Drop it", detail: "Remove the superseded flag" }],
      multiSelect: false,
    },
  ],
} as const;

export function buildOutcomeWithdrawScenarios(): readonly NamedScenarioFile[] {
  const endsOpenConsult = driveToBuilding({
    id: "guild/story-12-outcome-withdraw-ends-open-consult",
    title:
      "Story 12: withdrawing an outcome from designing cancels an open asked consult child and opens no waiting debt for chief-of-staff or user",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c1: bindChild("consult") },
        expect: { states: { $o1: "consulting", $c1: "asked" } },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: { _tag: "Withdraw", resolution: "Settled locally, leaving consult open" },
      },
      { expect: { states: { $o1: "building", $c1: "asked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Stop", question: "Revisit design" } },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "escalated", $esc: "talking" } },
      },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Redesign first" } },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraDesignReopen", findings: [FINDING] },
      },
      {
        expect: {
          states: { $o1: "designing", $c1: "asked" },
          seatDebts: { $cos: [], $user: [] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          phases: { $o1: "closed", $c1: "cancelled" },
          data: { $o1: { abandonedReason: REASON } },
          debts: { $o1: {}, $c1: {} },
          seatDebts: { $architect: [], $cos: [], $user: [] },
        },
      },
    )
    .build();

  const endsAwaitingEscalationAndUnblocksAwait = storyScenario({
    id: scenarioId("guild/story-12-outcome-withdraw-ends-awaiting-escalation-and-unblocks-await"),
    title:
      "Story 12: User withdrawing a shaped outcome cancels its awaiting escalation and unblocks a builder Await-ing the withdrawn outcome",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Target outcome to withdraw",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Waiting outcome",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$architect",
        payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
      },
      { expect: { states: { $o2: "shaped" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o2: "building" } } },
    )
    .bindSeat("$builder2", { binding: "case", case: "$o2", role: "builder" })
    .answer(
      {
        case: "$o2",
        seat: "$builder2",
        payload: {
          _tag: "Await",
          cases: ["$o1"],
          reason: "Wait for the target outcome to settle",
          decisions: [],
        },
      },
      { expect: { states: { $o2: "awaiting" }, seatDebts: { $builder2: [] } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Hold until sibling finishes",
          doneWhen: "Chief of staff decides",
          area: PROJECT,
          question: "Should we proceed?",
        },
      },
      {
        bind: { $esc: bindChildOn("$o1", "escalation") },
        expect: { states: { $o1: "shaped", $esc: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "Await", cases: ["$o2"], reason: "Waiting on sibling" },
      },
      {
        expect: { states: { $esc: "awaiting", $o1: "shaped" }, seatDebts: { $cos: [], $user: [] } },
      },
    )
    .answer(
      { case: "$o1", seat: "$user", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn", $o2: "building" },
          phases: { $o1: "closed", $esc: "cancelled" },
          data: { $o1: { abandonedReason: REASON }, $o2: { awaits: [] } },
          debts: { $o1: {}, $esc: {} },
          seatDebts: {
            $builder2: [{ case: "$o2", shape: "outcome-build-result" }],
            $cos: [],
            $user: [],
          },
        },
      },
    )
    .build();

  const preservesIndependentEscalationOrder = storyScenario({
    id: scenarioId("guild/story-12-outcome-withdraw-preserves-independent-escalation-order"),
    title:
      "Story 12: withdrawing a shaped outcome whose escalation ordered an independent outcome preserves that independent outcome until the escalation closes",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Target outcome with escalation order",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Waiting outcome",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$otherArchitect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: OTHER_PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$architect",
        payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
      },
      { expect: { states: { $o2: "shaped" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o2: "building" } } },
    )
    .bindSeat("$builder2", { binding: "case", case: "$o2", role: "builder" })
    .answer(
      {
        case: "$o2",
        seat: "$builder2",
        payload: {
          _tag: "Await",
          cases: ["$o1"],
          reason: "Wait for the target outcome to settle",
          decisions: [],
        },
      },
      { expect: { states: { $o2: "awaiting" }, seatDebts: { $builder2: [] } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Needs prerequisite seam first",
          doneWhen: "Chief of staff decides",
          area: PROJECT,
          question: "Should we order a separate seam outcome?",
        },
      },
      {
        bind: { $esc: bindChildOn("$o1", "escalation") },
        expect: { states: { $o1: "shaped", $esc: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: OTHER_PROJECT,
          title: "Independent seam outcome",
          doneWhen: "Seam lands cleanly",
          subtraction: "Remove workaround",
          decisions: [],
        },
      },
      {
        bind: { $independent: bindChildOn("$esc", "outcome") },
        expect: {
          states: { $o1: "shaped", $esc: "talking", $independent: "designing" },
          phases: { $independent: "open" },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "Await", cases: ["$o2"], reason: "Waiting on sibling" },
      },
      {
        expect: { states: { $esc: "awaiting", $o1: "shaped" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$user", payload: withdraw() },
      {
        expect: {
          states: {
            $o1: "withdrawing",
            $esc: "awaiting",
            $independent: "designing",
            $o2: "awaiting",
          },
          phases: { $o1: "open", $esc: "open", $independent: "open" },
          data: { $o1: { abandonedReason: REASON } },
          debts: { $o1: {} },
          seatDebts: {
            $lead: [],
            $otherArchitect: [{ case: "$independent", shape: "outcome-design" }],
            $cos: [],
            $user: [],
          },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Parent withdrawn; let independent order finish" },
      },
      {
        expect: {
          states: { $esc: "closing", $o1: "withdrawing", $independent: "designing" },
          phases: { $esc: "open", $independent: "open" },
        },
      },
    )
    .answer(
      {
        case: "$independent",
        seat: "$cos",
        payload: withdraw("Independent order completed or retired separately"),
      },
      {
        expect: {
          states: {
            $independent: "withdrawn",
            $esc: "closed",
            $o1: "withdrawn",
            $o2: "building",
          },
          phases: { $independent: "closed", $esc: "closed", $o1: "closed" },
          data: { $o1: { abandonedReason: REASON }, $o2: { awaits: [] } },
          seatDebts: {
            $builder2: [{ case: "$o2", shape: "outcome-build-result" }],
            $otherArchitect: [],
            $cos: [],
            $user: [],
          },
        },
      },
    )
    .build();

  return [
    {
      fileName: "outcome-withdraw-ends-open-consult.scenario.json",
      scenario: endsOpenConsult,
    },
    {
      fileName: "outcome-withdraw-ends-awaiting-escalation-and-unblocks-await.scenario.json",
      scenario: endsAwaitingEscalationAndUnblocksAwait,
    },
    {
      fileName: "outcome-withdraw-preserves-independent-escalation-order.scenario.json",
      scenario: preservesIndependentEscalationOrder,
    },
  ];
}
