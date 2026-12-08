import { bindChild, driveToBuilding, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a debt that waits on another open case is standing" (c-000640), written
// from its doneWhen, invariants and outOfScope alone. A seat whose answer to a consult or an
// escalation can only come after another open case ends says so on the trail with Await naming
// that case. Until it ends nobody owes anything on the waiting case, so the host wakes no one and
// marks no one stuck. The fact that ends the awaited case returns the same debt to the same seat,
// with no answer from anyone. The root conversation keeps Hold as its only wait. Every payload is
// spelled out here so the proof does not lean on fixtures the build changes.

const PROJECT = "alpha";
const cfg = outcomeConfig([{ id: PROJECT }]);

const QUESTION = {
  id: "q1",
  prompt: "Speed up the slow guide script, or raise its test timeout?",
  options: [
    { label: "Speed up the script", detail: "Shorten what the slow test runs" },
    { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
  ],
  multiSelect: false,
} as const;
const ASK = { _tag: "Ask", questions: [QUESTION] } as const;
const FORWARD = { _tag: "Forward", decisions: [] } as const;
const ANSWER = {
  _tag: "Answer",
  answers: [{ questionId: "q1", choice: ["Speed up the script"] }],
  decisions: [
    {
      decision: "Speed up the script",
      why: "A slow test is shortened, never given a longer limit",
      evidence: [],
    },
  ],
} as const;
const LEAD_ESCALATION = {
  _tag: "LeadEscalation",
  title: "Release decision for the User",
  doneWhen: "The User has decided",
  area: PROJECT,
  question: "Which release should the answer to the consult wait for?",
} as const;
const awaitCase = (id: string, reason: string) =>
  ({ _tag: "Await", cases: [id], reason, decisions: [] }) as const;
// An escalation's Await names the cases and the reason; it records no decisions.
const talkingAwait = (id: string, reason: string) =>
  ({ _tag: "Await", cases: [id], reason }) as const;
const closeRequest = (reason: string) => ({ _tag: "CloseRequest", reason }) as const;
const REFUSED = { result: { ok: false } } as const;

/** $o1 is building and its builder asked: $o1 consulting, $c1 asked and owed by the architect. */
const consulting = (id: string, title: string) =>
  driveToBuilding({ id, title, stories: ["story-12"], config: cfg, project: PROJECT })
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c1: bindChild("consult") },
        expect: {
          states: { $o1: "consulting", $c1: "asked" },
          seatDebts: { $builder: [], $lead: [] },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" });

const conversation = (title: string) =>
  ({
    protocol: "conversation",
    data: { kind: "subject", title, doneWhen: `${title} is done`, area: PROJECT, notes: [] },
  }) as const;

export function buildConsultAwaitProofScenarios(): readonly NamedScenarioFile[] {
  // The live case: the lead owes the forwarded consult, but its answer depends on the escalation
  // to the User. Awaiting it, the lead owes nothing; closing the escalation owes it again.
  const leadConsultAwaitsEscalation = consulting(
    "guild/story-12-consult-awaits-escalation",
    "Story 12: a lead who owes a forwarded consult answers Await on the escalation it opened, owes nothing while the escalation is open, and owes the same Answer again once it closes",
  )
    .answer(
      { case: "$c1", seat: "$architect", payload: FORWARD },
      { expect: { states: { $c1: "lead-asked", $o1: "consulting" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "consulting", $esc: "talking", $c1: "lead-asked" } },
      },
    )
    .answer(
      { case: "$c1", seat: "$lead", payload: awaitCase("$esc", "The answer depends on the User") },
      {
        expect: {
          data: { $c1: { awaits: ["$esc"] } },
          debts: { $c1: {} },
          seatDebts: { $lead: [], $architect: [], $builder: [] },
          states: { $o1: "consulting", $esc: "talking" },
        },
      },
    )
    // While the escalation is open the consult cannot be answered by anyone.
    .answer({ case: "$c1", seat: "$lead", payload: ANSWER }, { expect: { ...REFUSED } })
    .answer({ case: "$c1", seat: "$architect", payload: ANSWER }, { expect: { ...REFUSED } })
    // The fact that ends the escalation is the only cause: the lead owes the answer again.
    .answer(
      { case: "$esc", seat: "$cos", payload: closeRequest("The User decided") },
      {
        expect: {
          states: { $esc: "closed", $c1: "lead-asked", $o1: "consulting" },
          data: { $c1: { awaits: [] } },
          seatDebts: { $lead: [{ case: "$c1", shape: "consult-answer" }], $architect: [] },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$lead", payload: ANSWER },
      { expect: { states: { $c1: "answered", $o1: "building" }, seatDebts: { $lead: [] } } },
    )
    .build();

  // The architect's own consult waits the same way: owed by the architect, parked, owed again.
  const architectConsultAwaitsEscalation = consulting(
    "guild/story-12-architect-consult-awaits-escalation",
    "Story 12: an architect who owes a consult answers Await on an open escalation, owes nothing while it is open, and owes the same Answer again once it closes",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "consulting", $esc: "talking", $c1: "asked" } },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$architect",
        payload: awaitCase("$esc", "The answer depends on the escalation"),
      },
      {
        expect: {
          data: { $c1: { awaits: ["$esc"] } },
          debts: { $c1: {} },
          seatDebts: { $architect: [], $lead: [], $builder: [] },
        },
      },
    )
    .answer({ case: "$c1", seat: "$architect", payload: ANSWER }, { expect: { ...REFUSED } })
    .answer(
      { case: "$esc", seat: "$cos", payload: closeRequest("Settled") },
      {
        expect: {
          states: { $esc: "closed", $c1: "asked" },
          data: { $c1: { awaits: [] } },
          seatDebts: { $architect: [{ case: "$c1", shape: "consult-answer" }], $lead: [] },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$architect", payload: ANSWER },
      { expect: { states: { $c1: "answered", $o1: "building" } } },
    )
    .build();

  // An escalation's chief of staff waits on another case the same way: it owes nothing while the
  // consult it waits for is open, and owes talking again once the consult is answered.
  const escalationAwaitsConsult = consulting(
    "guild/story-12-escalation-awaits-case",
    "Story 12: a chief of staff whose escalation can only be answered after a consult ends answers Await on it, owes nothing meanwhile, and owes the escalation again once the consult is answered",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "consulting", $esc: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: talkingAwait("$c1", "The builder's consult settles the decision"),
      },
      {
        expect: {
          data: { $esc: { awaits: ["$c1"] } },
          debts: { $esc: {} },
          seatDebts: { $cos: [], $lead: [] },
          states: { $c1: "asked" },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$architect", payload: ANSWER },
      {
        expect: {
          states: { $c1: "answered", $o1: "building", $esc: "talking" },
          data: { $esc: { awaits: [] } },
        },
      },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: closeRequest("Decision made") },
      { expect: { states: { $esc: "closed" } } },
    )
    .build();

  // A wait that can never end is not a trap: the optional CloseRequest leaves awaiting for closing,
  // clears awaits and lets the escalation finish, and it opens no debt while the wait stands.
  const escalationClosesWhileAwaiting = consulting(
    "guild/story-12-escalation-closes-while-awaiting",
    "Story 12: a chief of staff whose escalation awaits a case that never ends closes the escalation with CloseRequest, which clears awaits and lets it finish",
  )
    .open("$never", conversation("A case that never ends"), {
      expect: { states: { $never: "talking" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "consulting", $esc: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: talkingAwait("$never", "Waiting on a case that will never end"),
      },
      {
        expect: {
          data: { $esc: { awaits: ["$never"] } },
          debts: { $esc: {} },
          seatDebts: { $cos: [], $lead: [] },
        },
      },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: closeRequest("The awaited case will never end") },
      {
        expect: {
          states: { $esc: "closed", $never: "talking", $o1: "consulting" },
          data: { $esc: { awaits: [] } },
        },
      },
    )
    .build();

  // The root conversation keeps Hold as its only wait.
  const rootConversationHasNoAwait = storyScenario({
    id: scenarioId("guild/story-2-root-conversation-keeps-hold-only"),
    title: "Story 2: the root conversation refuses Await and keeps Hold as its one way to wait",
    stories: [storyId("story-2")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .open("$c1", conversation("Queue holder"))
    .open("$c2", conversation("Awaited case"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$c1", seat: "$cos", payload: talkingAwait("$c2", "Wait for the other case") },
      { expect: { ...REFUSED, states: { $c1: "talking", $c2: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "Hold", understood: "Order the follow-up", after: ["$c2"] },
      },
      { expect: { states: { $c1: "talking" } } },
    )
    .build();

  return [
    {
      fileName: "consult-await-lead-consult-awaits-escalation.scenario.json",
      scenario: leadConsultAwaitsEscalation,
    },
    {
      fileName: "consult-await-architect-consult-awaits-escalation.scenario.json",
      scenario: architectConsultAwaitsEscalation,
    },
    {
      fileName: "consult-await-escalation-awaits-case.scenario.json",
      scenario: escalationAwaitsConsult,
    },
    {
      fileName: "consult-await-escalation-closes-while-awaiting.scenario.json",
      scenario: escalationClosesWhileAwaiting,
    },
    {
      fileName: "consult-await-root-conversation-keeps-hold-only.scenario.json",
      scenario: rootConversationHasNoAwait,
    },
  ];
}
