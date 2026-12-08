import { testConfig } from "../../config/index.ts";
import { bindChild, bindChildOn, driveToShaped, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import {
  CLARITY_CLEAR_ANSWER,
  TRACER_VALID_BRIEF,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";

// Proof for the order "standing conversation steps stop waking the chief of staff when nothing
// changed", written from its doneWhen, invariants and outOfScope alone. An open area and an open
// conversation owe nothing to anyone, yet every answer they took before is still accepted. A lead's
// escalation still owes the chief of staff a talking-answer, and a User's reply on a conversation
// still records a message to the chief of staff.

const ORDER = {
  _tag: "Order",
  decisions: [],
  project: "alpha",
  title: "Ship checkout",
  doneWhen: "Checkout tests pass",
  subtraction: "Remove legacy cart helper",
} as const;

const topic = (title: string) =>
  ({
    _tag: "OpenTopic",
    kind: "subject",
    title,
    doneWhen: `${title} settled`,
    first: `Can we settle ${title.toLowerCase()}?`,
  }) as const;

export function buildStandingStepsProofScenarios(): readonly NamedScenarioFile[] {
  const owesNothing = driveToShaped({
    id: "guild/story-10-standing-steps-owe-nothing-escalation-still-owes",
    title:
      "Story 10: an open area and conversation owe nothing yet accept every answer, and a lead's escalation still owes the chief of staff",
    stories: ["story-10"],
    config: outcomeConfig([{ id: "alpha" }]),
    project: "alpha",
  })
    .open("$a", { protocol: "area", data: { area: "alpha" } })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$a", seat: "$cos", payload: topic("Checkout") },
      {
        bind: { $t: bindChildOn("$a", "conversation", "topic") },
        expect: {
          states: { $a: "open", $t: "talking" },
          debts: { $a: {}, $t: {} },
          seatDebts: { $cos: [], $user: [] },
        },
      },
    )
    .answer(
      { case: "$t", seat: "$cos", payload: { _tag: "Note", understood: "Checkout first" } },
      { expect: { states: { $t: "talking" }, debts: { $t: {} }, seatDebts: { $cos: [] } } },
    )
    .answer(
      {
        case: "$t",
        seat: "$cos",
        payload: { _tag: "Reply", summary: "Ordering it", understood: "User wants checkout" },
      },
      { expect: { states: { $t: "talking" }, debts: { $t: {} }, seatDebts: { $cos: [] } } },
    )
    .answer(
      { case: "$t", seat: "$cos", payload: ORDER },
      {
        bind: { $o2: bindChildOn("$t", "outcome") },
        expect: { states: { $t: "talking", $o2: "designing" }, seatDebts: { $cos: [] } },
      },
    )
    .answer(
      { case: "$a", seat: "$user", payload: topic("Billing") },
      {
        bind: { $t2: bindChildOn("$a", "conversation", "topic") },
        expect: { states: { $a: "open", $t2: "talking" }, seatDebts: { $cos: [], $user: [] } },
      },
    )
    .answer(
      { case: "$t2", seat: "$user", payload: { _tag: "CloseRequest", reason: "Not needed" } },
      { expect: { states: { $t2: "closed" }, seatDebts: { $cos: [], $user: [] } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Clarify scope",
          doneWhen: "Chief of staff clarifies",
          area: "alpha",
          question: "Should checkout include refunds?",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $esc: "talking" },
          seatDebts: { $cos: [{ case: "$esc", shape: "escalation-talking-answer" }] },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Refunds stay out of scope" },
      },
      { expect: { states: { $esc: "closed" }, seatDebts: { $cos: [] } } },
    )
    .build();

  const userReplyTells = storyScenario({
    id: scenarioId("guild/story-10-standing-steps-user-reply-tells-chief"),
    title:
      "Story 10: a User's reply on a conversation records a message to the chief of staff, and the conversation then owes nothing",
    stories: [storyId("story-10")],
    origin: { kind: "compiled-from-config", config: testConfig() },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Release window",
        doneWhen: "Window agreed",
        area: "core",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "AcceptScope", project: "demo-app", scopeId: "v2" },
        },
      },
      {
        bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
        expect: { states: { $c1: "checking-brief" } },
      },
    )
    .bindSeat("$rev1", {
      binding: "case",
      role: "reviewer",
      case: "$cl1",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$cl1", seat: "$rev1", payload: CLARITY_CLEAR_ANSWER },
      { expect: { states: { $c1: "waiting-on-you" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$user",
        payload: { _tag: "UserReply", reply: "Ship on Thursday" },
      },
      {
        expect: {
          states: { $c1: "talking" },
          debts: { $c1: {} },
          seatDebts: { $cos: [], $user: [] },
          trail: {
            scope: "step",
            contains: [{ kind: "message-recorded", to_role: "chief-of-staff" }],
          },
        },
      },
    )
    .build();

  return [
    {
      fileName: "standing-steps-owe-nothing-escalation-still-owes.scenario.json",
      scenario: owesNothing,
    },
    { fileName: "standing-steps-user-reply-tells-chief.scenario.json", scenario: userReplyTells },
  ];
}
