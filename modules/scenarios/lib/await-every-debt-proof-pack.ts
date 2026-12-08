import { testConfig } from "../../config/index.ts";
import {
  PROOF_ANSWER,
  READY_BREAK,
  SMALL_DESIGN,
  bindChildOn,
  driveToReading,
  driveToShaped,
  outcomeConfig,
} from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a debt held for another case is an Await on the trail, for every debt
// shape" (c-000783), written from its doneWhen, invariants and outOfScope alone. A seat that owes
// a work debt but must wait for another case answers Await naming it. The case then waits owing
// nothing (so the seat is not stuck and is not woken early), and the fact that ends the awaited
// case steps it back to the very state it left, awaits cleared, owing the same debt again. A
// wait that can never end is leavable through CancelAwait. Every payload is spelled out here.

const BETA = "beta";
const ALPHA = "alpha";
const FULL = "full";

const cfg = outcomeConfig([
  { id: BETA },
  { id: ALPHA },
  { id: FULL, overrides: { readers: "full" } },
]);

const REASON = "The answer needs the sibling's change on the default branch first";
const SIBLING = {
  protocol: "outcome",
  scope: ALPHA,
  data: {
    project: ALPHA,
    title: "Sibling change the first case waits on",
    doneWhen: "Checks green and observed",
    subtraction: "Remove superseded code path",
  },
} as const;
const withdraw = { _tag: "Withdraw", reason: "The sibling is not needed" } as const;
const design = { _tag: "Design", ...SMALL_DESIGN } as const;
const step = <C extends string>(c: C, from: string, to: string) =>
  ({ kind: "step-taken", case: c, from, to }) as const;

const leadAwait = {
  _tag: "Await",
  cases: ["$o2"],
  reason: REASON,
  decisions: [],
} as const;
const plainAwait = { _tag: "Await", cases: ["$o2"], reason: REASON } as const;

const LEAD_OWES = [{ case: "$o1", shape: "outcome-lead-answer" }] as const;

export function buildAwaitEveryDebtProofScenarios(): readonly NamedScenarioFile[] {
  // doneWhen: a lead holding a debt (Go on a shaped design) until another case ends answers
  // Await. The outcome waits owing nothing, and the sibling's end hands the same debt back.
  const leadAwaitsShaped = driveToShaped({
    id: "guild/story-12-lead-await-wakes-lead-when-sibling-ends",
    title:
      "Story 12: a lead's Await on a sibling parks a shaped outcome owing nothing, and the sibling's end steps it back to shaped with the lead owing Go again",
    stories: ["story-12"],
    config: cfg,
    project: BETA,
    design: SMALL_DESIGN,
  })
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$lead", payload: leadAwait },
      {
        expect: {
          states: { $o1: "awaiting", $o2: "designing" },
          data: { $o1: { awaits: ["$o2"] } },
          debts: { $o1: {} },
          seatDebts: { $lead: [] },
          trail: { scope: "step", contains: [step("$o1", "shaped", "awaiting")] },
        },
      },
    )
    // Nothing the lead answers moves the case while the sibling is open.
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { result: { ok: false }, states: { $o1: "awaiting" } } },
    )
    .answer(
      { case: "$o2", seat: "$user", payload: withdraw },
      {
        expect: {
          states: { $o2: "withdrawn", $o1: "shaped" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $lead: LEAD_OWES },
          trail: { scope: "step", contains: [step("$o1", "awaiting", "shaped")] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  // The lead's wait is not tied to building: from reading the case returns to reading.
  const leadAwaitsReading = driveToReading({
    id: "guild/story-12-lead-await-returns-to-reading",
    title:
      "Story 12: a lead's Await while the readings are ready returns the outcome to reading, not to building, and Accept still moves it to merging",
    stories: ["story-12"],
    config: cfg,
    project: BETA,
    design: { ...SMALL_DESIGN, changeKind: "same-shape" },
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: READY_BREAK,
      },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$lead", payload: leadAwait },
      {
        expect: {
          states: { $o1: "awaiting" },
          debts: { $o1: {} },
          seatDebts: { $lead: [] },
          trail: { scope: "step", contains: [step("$o1", "reading", "awaiting")] },
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$user", payload: withdraw },
      {
        expect: {
          states: { $o1: "reading" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $lead: LEAD_OWES },
          trail: { scope: "step", contains: [step("$o1", "awaiting", "reading")] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();

  // invariant 3: a wait that cannot end is cancellable, and the case resumes where it left.
  const cancelAwait = driveToShaped({
    id: "guild/story-15-cancel-await-leaves-an-unendable-wait",
    title:
      "Story 15: the lead's CancelAwait clears the awaits of a wait that cannot end, returns the outcome to shaped owing the lead Go, and leaves the sibling open",
    stories: ["story-15"],
    config: cfg,
    project: BETA,
    design: SMALL_DESIGN,
  })
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: leadAwait },
      { expect: { states: { $o1: "awaiting" }, seatDebts: { $lead: [] } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "CancelAwait", reason: "The awaited case will never end" },
      },
      {
        expect: {
          states: { $o1: "shaped", $o2: "designing" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $lead: LEAD_OWES },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  // The architect's design debt accepts Await, and Design is a tagged answer beside it.
  const architectAwaits = storyScenario({
    id: scenarioId("guild/story-12-architect-await-wakes-architect-when-sibling-ends"),
    title:
      "Story 12: an architect's Await on a sibling parks a designing outcome owing nothing, and the sibling's end hands the design back, still answered by Design",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: BETA,
        data: {
          project: BETA,
          title: "Change that waits on a sibling before its design",
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$architect", { binding: "field", role: "architect", field: "project", value: BETA })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: BETA })
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$architect", payload: leadAwait },
      {
        expect: {
          states: { $o1: "awaiting", $o2: "designing" },
          data: { $o1: { awaits: ["$o2"] } },
          debts: { $o1: {} },
          trail: { scope: "step", contains: [step("$o1", "designing", "awaiting")] },
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$user", payload: withdraw },
      {
        expect: {
          states: { $o2: "withdrawn", $o1: "designing" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $architect: [{ case: "$o1", shape: "outcome-design" }] },
          trail: { scope: "step", contains: [step("$o1", "awaiting", "designing")] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: design },
      { expect: { states: { $o1: "shaped" }, seatDebts: { $lead: LEAD_OWES } } },
    )
    .build();

  // The verifier's proof debt accepts Await while proving, and Written still ends it.
  const verifierAwaits = driveToShaped({
    id: "guild/story-12-verifier-await-wakes-verifier-when-sibling-ends",
    title:
      "Story 12: a verifier's Await on a sibling parks a proving outcome owing nothing, and the sibling's end hands the proof back, still answered by Written",
    stories: ["story-12"],
    config: cfg,
    project: FULL,
    design: SMALL_DESIGN,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "proving" } } },
    )
    .bindSeat("$verifier", { binding: "case", role: "verifier", case: "$o1" })
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$verifier", payload: plainAwait },
      {
        expect: {
          states: { $o1: "awaiting" },
          data: { $o1: { awaits: ["$o2"] } },
          debts: { $o1: {} },
          seatDebts: { $verifier: [] },
          trail: { scope: "step", contains: [step("$o1", "proving", "awaiting")] },
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$user", payload: withdraw },
      {
        expect: {
          states: { $o1: "proving" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $verifier: [{ case: "$o1", shape: "proof-written" }] },
          trail: { scope: "step", contains: [step("$o1", "awaiting", "proving")] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  // A reading's reviewer debt accepts Await. The reading waits owing nothing, and its outcome
  // stays in reading until the reading is answered after the wait.
  const reviewerAwaits = driveToReading({
    id: "guild/story-12-reading-await-wakes-reviewer-when-sibling-ends",
    title:
      "Story 12: a reviewer's Await on a sibling parks the reading owing nothing, and the sibling's end hands the verdict back to the reviewer",
    stories: ["story-12"],
    config: cfg,
    project: BETA,
    design: { ...SMALL_DESIGN, changeKind: "same-shape" },
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$r_rev", seat: "$rev_r", payload: plainAwait },
      {
        expect: {
          states: { $o1: "reading" },
          data: { $r_rev: { awaits: ["$o2"] } },
          debts: { $r_rev: {} },
          seatDebts: { $rev_r: [] },
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$user", payload: withdraw },
      {
        expect: {
          data: { $r_rev: { awaits: [] } },
          seatDebts: { $rev_r: [{ case: "$r_rev", shape: "break-reading" }] },
        },
      },
    )
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: READY_BREAK,
      },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .build();

  // A delegation held in attention accepts Await from the chief of staff or the User.
  const delegationAwaits = storyScenario({
    id: scenarioId("guild/story-12-delegation-await-wakes-chief-of-staff-when-case-ends"),
    title:
      "Story 12: a chief of staff's Await on a delegation in attention parks it owing nothing, and the awaited case's end hands the delegation back to attention",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: testConfig({ federation: true }) },
  })
    .open("$c1", {
      protocol: "conversation",
      data: { kind: "subject", area: "core", title: "Release", doneWhen: "Done", notes: [] },
    })
    .open("$c2", {
      protocol: "conversation",
      data: { kind: "subject", area: "core", title: "Prerequisite", doneWhen: "Done", notes: [] },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Delegate",
          targetInstance: "telar",
          targetCase: "c-000012",
          title: "Ship v0.13.0",
          summary: "Wake home when telar/c-000012 closes",
        },
      },
      {
        bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") },
        expect: { states: { $d1: "tracking" } },
      },
    )
    .worldEvent(
      {
        kind: "check",
        check: "instance.case",
        args: { instance: "telar", case: "c-000012", failStates: ["escalated", "waiting-on-you"] },
        ok: false,
      },
      { expect: { states: { $d1: "attention" } } },
    )
    .answer(
      {
        case: "$d1",
        seat: "$cos",
        payload: { _tag: "Await", cases: ["$c2"], reason: "The remote case needs $c2 first" },
      },
      {
        expect: {
          states: { $c2: "talking" },
          data: { $d1: { awaits: ["$c2"] } },
          debts: { $d1: {} },
        },
      },
    )
    .answer(
      { case: "$c2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Done" } },
      {
        expect: {
          states: { $c2: "closed", $d1: "attention" },
          data: { $d1: { awaits: [] } },
          seatDebts: { $cos: [{ case: "$d1", shape: "delegation-answer" }] },
        },
      },
    )
    .answer(
      { case: "$d1", seat: "$cos", payload: { _tag: "CloseDelegation", resolution: "Done" } },
      { expect: { states: { $d1: "done" } } },
    )
    .build();

  return [
    {
      fileName: "await-every-debt-lead-wakes-when-sibling-ends.scenario.json",
      scenario: leadAwaitsShaped,
    },
    {
      fileName: "await-every-debt-lead-returns-to-reading.scenario.json",
      scenario: leadAwaitsReading,
    },
    { fileName: "await-every-debt-cancel-await.scenario.json", scenario: cancelAwait },
    { fileName: "await-every-debt-architect.scenario.json", scenario: architectAwaits },
    { fileName: "await-every-debt-verifier.scenario.json", scenario: verifierAwaits },
    { fileName: "await-every-debt-reviewer.scenario.json", scenario: reviewerAwaits },
    { fileName: "await-every-debt-delegation.scenario.json", scenario: delegationAwaits },
  ];
}
