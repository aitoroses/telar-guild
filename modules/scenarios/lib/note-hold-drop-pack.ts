import { bindChildOn, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Held notes beyond the proof's wake. A held note whose cases can never end, here its own conversation, would strand both: the hold
// waits for the conversation and the conversation cannot finish while the hold is open. The chief
// of staff's Drop ends the hold with no note-due, and the conversation then closes.

const cfg = outcomeConfig([{ id: "beta" }]);
const toChief = { kind: "message-recorded", to_role: "chief-of-staff" } as const;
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
    origin: { kind: "compiled-from-config", config: cfg },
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
          trail: { scope: "step", absent: [toChief] },
        },
      },
    )
    .build();

  // note-due carries the note with a 2,000-character limit, so Hold refuses a longer note at
  // admission instead of failing the pass that ends the awaited case.
  const limit = storyScenario({
    id: scenarioId("guild/story-2-hold-longer-than-its-wake-is-refused"),
    title:
      "Story 2: a held note up to the note-due limit is accepted and one character more is refused",
    stories: [storyId("story-2")],
    origin: { kind: "compiled-from-config", config: cfg },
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
      { expect: { states: { $c1: "talking" }, trail: { scope: "step", absent: [toChief] } } },
    )
    .answer(
      { case: "$c2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Awaited case done" } },
      {
        expect: {
          states: { $c2: "closed" },
          trail: { scope: "step", contains: [toChief], counts: [{ match: toChief, equals: 1 }] },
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
