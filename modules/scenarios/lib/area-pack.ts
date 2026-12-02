import { bindChildOn, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const openTopic = {
  _tag: "OpenTopic",
  kind: "subject",
  title: "Runners",
  doneWhen: "The bb runner is deleted",
  first: "Can we drop the bb runner now?",
} as const;

const openPersonTopic = {
  _tag: "OpenTopic",
  kind: "person",
  title: "Design partner sync",
  doneWhen: "Sync items captured",
  first: "Track ongoing 1:1 follow-ups.",
} as const;

const openRitualTopic = {
  _tag: "OpenTopic",
  kind: "ritual",
  title: "Daily status digest",
  doneWhen: "Today's status reviewed",
  first: "Run the daily status review.",
} as const;

export function buildAreaScenarios(): readonly NamedScenarioFile[] {
  const config = outcomeConfig([{ id: "alpha" }, { id: "beta" }]);

  const topicInItsArea = storyScenario({
    id: scenarioId("guild/area-opens-topic-only-in-its-area"),
    title:
      "An area seat opens subject, person, and ritual topics in its own area and is refused in another",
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
              kind: "subject",
              area: "alpha",
              title: "Runners",
              doneWhen: "The bb runner is deleted",
              first: "Can we drop the bb runner now?",
            },
          },
        },
      },
    )
    .answer(
      { case: "$a", seat: "$seatA", payload: openPersonTopic },
      {
        bind: { $tp: bindChildOn("$a", "conversation", "topic") },
        expect: {
          states: { $a: "open" },
          caseData: {
            $tp: {
              kind: "person",
              area: "alpha",
              title: "Design partner sync",
              doneWhen: "Sync items captured",
              first: "Track ongoing 1:1 follow-ups.",
            },
          },
        },
      },
    )
    .answer(
      { case: "$a", seat: "$seatA", payload: openRitualTopic },
      {
        bind: { $tr: bindChildOn("$a", "conversation", "topic") },
        expect: {
          states: { $a: "open" },
          caseData: {
            $tr: {
              kind: "ritual",
              area: "alpha",
              title: "Daily status digest",
              doneWhen: "Today's status reviewed",
              first: "Run the daily status review.",
            },
          },
        },
      },
    )
    .bindSeat(
      "$topic",
      { binding: "case", role: "topic", case: "$t" },
      { expect: { views: { $seatA: { visibleCases: ["$a", "$t", "$tp", "$tr"] } } } },
    )
    .build();

  return [
    { fileName: "area-opens-topic-only-in-its-area.scenario.json", scenario: topicInItsArea },
  ];
}
