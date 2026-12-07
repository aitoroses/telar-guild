import { bindChildOn, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// A held note whose cases can never end, here its own conversation, would strand both: the hold
// waits for the conversation and the conversation cannot finish while the hold is open. The chief
// of staff's Drop ends the hold with no note-due, and the conversation then closes.

const cfg = outcomeConfig([{ id: "beta" }]);
const toChief = { kind: "message-recorded", to_role: "chief-of-staff" } as const;

export function buildNoteHoldDropScenarios(): readonly NamedScenarioFile[] {
  const drop = storyScenario({
    id: scenarioId("guild/story-2-chief-drops-a-held-note-that-cannot-come-due"),
    title: "Story 2: the chief of staff drops a held note that waits on its own conversation",
    stories: [storyId("story-2")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Queue holder",
        doneWhen: "Queue holder is done",
        area: "beta",
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: { _tag: "Hold", understood: "Order after this closes", after: ["$c1"] },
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

  return [
    {
      fileName: "542-story-2-chief-drops-a-held-note-that-cannot-come-due.scenario.json",
      scenario: drop,
    },
  ];
}
