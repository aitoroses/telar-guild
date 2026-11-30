import { bindChildOn, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const openTopic = {
  _tag: "OpenTopic",
  title: "Runners",
  doneWhen: "The bb runner is deleted",
  first: "Can we drop the bb runner now?",
} as const;

export function buildAreaScenarios(): readonly NamedScenarioFile[] {
  const config = outcomeConfig([{ id: "alpha" }, { id: "beta" }]);

  const topicInItsArea = storyScenario({
    id: scenarioId("guild/area-opens-topic-only-in-its-area"),
    title: "An area seat opens a topic in its own area and is refused in another",
    stories: [storyId("story-1")],
    origin: { kind: "compiled-from-config", config },
  })
    .open("$a", { protocol: "area", data: { area: "alpha" } })
    .open("$b", { protocol: "area", data: { area: "beta" } })
    .bindSeat("$seatA", { binding: "ancestor", role: "area", protocol: "area", case: "$a" })
    .bindSeat("$seatB", { binding: "ancestor", role: "area", protocol: "area", case: "$b" })
    .answer(
      { case: "$a", seat: "$seatB", payload: openTopic },
      { expect: { result: { ok: false, code: "SEAT_NOT_ELIGIBLE" } } },
    )
    .answer(
      { case: "$a", seat: "$seatA", payload: openTopic },
      {
        bind: { $t: bindChildOn("$a", "conversation", "topic") },
        expect: {
          states: { $a: "open" },
          caseData: {
            $t: {
              area: "alpha",
              title: "Runners",
              doneWhen: "The bb runner is deleted",
              first: "Can we drop the bb runner now?",
            },
          },
        },
      },
    )
    .bindSeat(
      "$topic",
      { binding: "case", role: "topic", case: "$t" },
      { expect: { views: { $seatA: { visibleCases: ["$a", "$t"] } } } },
    )
    .build();

  return [
    { fileName: "area-opens-topic-only-in-its-area.scenario.json", scenario: topicInItsArea },
  ];
}
