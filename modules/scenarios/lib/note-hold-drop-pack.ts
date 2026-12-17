import { bindChildOn, outcomeFixture } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Held notes beyond the proof's debt. A held note whose cases can never end, here its own
// conversation, would strand both: the hold waits for the conversation and the conversation cannot
// finish while the hold is open. The chief of staff's Drop ends the hold, which never came due and
// left no debt, and the conversation then closes.

const cfg = outcomeFixture([{ id: "beta" }]);
const conversation = (title: string) =>
  ({
    protocol: "conversation",
    data: { kind: "subject", title, doneWhen: `${title} is done`, area: "beta", notes: [] },
  }) as const;
const hold = (understood: string, after: readonly string[]) =>
  ({ _tag: "Hold", understood, after }) as const;

const noteOf = (length: number) => "Order the follow-up. ".repeat(100).slice(0, length);

export function buildNoteHoldDropScenarios(): readonly NamedScenarioFile[] {
  const drop = storyScenario({
    id: scenarioId("guild/story-2-chief-drops-a-held-note-that-cannot-come-due"),
    title: "Story 2: the chief of staff drops a held note that waits on its own conversation",
    stories: [storyId("story-2")],
    origin: { kind: "compiled-from-config", config: cfg() },
  })
    .open("$c1", conversation("Queue holder"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: hold("Order after this closes", ["$c1"]),
      },
      { bind: { $h: bindChildOn("$c1", "hold") }, expect: { states: { $h: "holding" } } },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Done here" } },
      { expect: { states: { $c1: "closing", $h: "holding" } } },
    )
    .answer(
      { case: "$h", seat: "$cos", payload: { _tag: "Drop", reason: "It waits on itself" } },
      {
        expect: {
          states: { $h: "dropped", $c1: "closed" },
          seatDebts: { $cos: [] },
        },
      },
    )
    .build();

  // The hold shows its note on the chief's debt, so Hold takes a note of at most 2,000 characters
  // and refuses a longer one at admission.
  const limit = storyScenario({
    id: scenarioId("guild/story-2-hold-longer-than-its-wake-is-refused"),
    title:
      "Story 2: a held note up to 2,000 characters is accepted and one character more is refused",
    stories: [storyId("story-2")],
    origin: { kind: "compiled-from-config", config: cfg() },
  })
    .open("$c1", conversation("Queue holder"))
    .open("$c2", conversation("Awaited case"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$c1", seat: "$cos", payload: hold(noteOf(2001), ["$c2"]) },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          trail: { scope: "step", absent: [{ kind: "case-opened" }] },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: hold(noteOf(2000), ["$c2"]) },
      { bind: { $h: bindChildOn("$c1", "hold") }, expect: { states: { $c1: "talking" } } },
    )
    .answer(
      { case: "$c2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Awaited case done" } },
      {
        expect: {
          states: { $c2: "closed", $h: "due" },
          data: { $h: { note: noteOf(2000) } },
          seatDebts: { $cos: [{ case: "$h", shape: "hold-answer" }] },
        },
      },
    )
    .build();

  return [
    {
      fileName: "542-story-2-chief-drops-a-held-note-that-cannot-come-due.scenario.json",
      scenario: drop,
    },
    {
      fileName: "543-story-2-hold-longer-than-its-wake-is-refused.scenario.json",
      scenario: limit,
    },
  ];
}
