import { bindChildOn, outcomeFixture } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a due hold leaves a debt on its holder until acted on or dropped", written
// from its doneWhen, invariants and outOfScope alone. While any case a hold names is open, the
// chief of staff owes nothing on it. On the pass that ends the last of them the hold is due and the
// chief's seat owes hold-answer on it, with no message sent. The debt clears only when the chief
// answers Order (the outcome opens under the root conversation, for the lead), Hold (the hold waits
// again on the new cases and the debt returns when they end) or Drop.

const cfg = outcomeFixture([{ id: "beta" }]);
const toChief = { kind: "message-recorded", to_role: "chief-of-staff" } as const;
const conversation = (title: string) =>
  ({
    protocol: "conversation",
    data: { kind: "subject", title, doneWhen: `${title} is done`, area: "beta", notes: [] },
  }) as const;
const hold = (understood: string, after: readonly string[]) =>
  ({ _tag: "Hold", understood, after }) as const;
const closeRequest = (reason: string) => ({ _tag: "CloseRequest", reason }) as const;
const ORDER = {
  _tag: "Order",
  project: "beta",
  title: "Write the CLI ADR",
  doneWhen: "The CLI ADR is merged",
  subtraction: "Nothing is removed",
} as const;

const HOLD_VARIANTS = ["Drop", "Hold", "Order", "OrderPart"] as const;
/** The chief's seat owes hold-answer on the hold and nothing else. */
const owesHold = {
  debts: { $h: { "chief-of-staff": { shape: "hold-answer", variants: HOLD_VARIANTS } } },
  seatDebts: { $cos: [{ case: "$h", shape: "hold-answer" }] },
} as const;
const owesNothing = { debts: { $h: {} }, seatDebts: { $cos: [] } } as const;
const noMessage = { trail: { scope: "step", absent: [toChief] } } as const;

const start = (id: string, title: string, after: readonly string[]) =>
  storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-2")],
    origin: { kind: "compiled-from-config", config: cfg() },
  })
    .open("$c1", conversation("Queue holder"))
    .open("$c2", conversation("First awaited case"))
    .open("$c3", conversation("Second awaited case"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$c1", seat: "$cos", payload: hold("Order the CLI ADR", after) },
      {
        bind: { $h: bindChildOn("$c1", "hold") },
        expect: { states: { $h: "holding" }, ...owesNothing },
      },
    );

/** A hold on $c2 alone, driven to due. */
const due = (id: string, title: string) =>
  start(id, title, ["$c2"]).answer(
    { case: "$c2", seat: "$cos", payload: closeRequest("Awaited case done") },
    { expect: { states: { $c2: "closed", $h: "due" }, ...owesHold, ...noMessage } },
  );

export function buildNoteHoldProofScenarios(): readonly NamedScenarioFile[] {
  const owes = start(
    "guild/story-2-hold-due-owes-chief-a-debt",
    "Story 2: a hold naming two cases leaves the chief no hold debt while either is open; on the pass that ends the last it is due and the chief's seat owes hold-answer on it",
    ["$c2", "$c3"],
  )
    .answer(
      { case: "$c3", seat: "$cos", payload: closeRequest("Second case done first") },
      { expect: { states: { $c3: "closed", $h: "holding" }, ...owesNothing } },
    )
    .answer(
      { case: "$c2", seat: "$cos", payload: closeRequest("Last awaited case done") },
      { expect: { states: { $c2: "closed", $h: "due" }, ...owesHold, ...noMessage } },
    )
    .build();

  const order = due(
    "guild/story-2-order-clears-a-due-hold-debt",
    "Story 2: Order on a due hold ends it ordered, opens an outcome under the root conversation for the lead, and the chief's seat owes nothing on the hold",
  )
    .answer(
      { case: "$h", seat: "$cos", payload: ORDER },
      {
        bind: { $o: bindChildOn("$c1", "outcome", "lead") },
        expect: {
          states: { $h: "ordered", $o: "designing" },
          data: { $o: { project: "beta", title: ORDER.title, doneWhen: ORDER.doneWhen } },
          ...owesNothing,
        },
      },
    )
    .build();

  const rehold = due(
    "guild/story-2-rehold-clears-a-due-hold-debt-and-it-returns",
    "Story 2: Hold on a due hold returns it to holding with the new after and clears the debt; when that case ends the debt is back",
  )
    .answer(
      { case: "$h", seat: "$cos", payload: { _tag: "Hold", after: ["$c3"] } },
      {
        expect: {
          states: { $h: "holding" },
          data: { $h: { after: ["$c3"], note: "Order the CLI ADR" } },
          ...owesNothing,
        },
      },
    )
    .answer(
      { case: "$c3", seat: "$cos", payload: closeRequest("New awaited case done") },
      { expect: { states: { $c3: "closed", $h: "due" }, ...owesHold } },
    )
    .answer(
      { case: "$h", seat: "$cos", payload: { _tag: "Drop", reason: "No longer wanted" } },
      { expect: { states: { $h: "dropped" }, ...owesNothing } },
    )
    .build();

  const drop = due(
    "guild/story-2-drop-clears-a-due-hold-debt",
    "Story 2: Drop on a due hold ends it dropped and clears the debt, and a hold due with no seat owing is never reached",
  )
    .answer(
      { case: "$h", seat: "$cos", payload: { _tag: "Drop", reason: "No longer wanted" } },
      {
        expect: {
          states: { $h: "dropped" },
          trail: { scope: "step", absent: [{ kind: "case-opened" }, toChief] },
          ...owesNothing,
        },
      },
    )
    // With no hold open, the conversation that held it closes.
    .answer(
      { case: "$c1", seat: "$cos", payload: closeRequest("Queue empty") },
      { expect: { states: { $c1: "closed" } } },
    )
    .build();

  return [
    { fileName: "540-story-2-hold-due-owes-chief-a-debt.scenario.json", scenario: owes },
    { fileName: "541-story-2-order-clears-a-due-hold-debt.scenario.json", scenario: order },
    {
      fileName: "544-story-2-rehold-clears-a-due-hold-debt-and-it-returns.scenario.json",
      scenario: rehold,
    },
    { fileName: "545-story-2-drop-clears-a-due-hold-debt.scenario.json", scenario: drop },
  ];
}
