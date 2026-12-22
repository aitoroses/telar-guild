import type { objectives } from "../../queries/index.ts";
import { improvementScenarios } from "./improvement-pack.ts";
import { improvementsDueProof } from "./improvements-due-pack.ts";
import { bindChildOn, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import {
  CLARITY_CLEAR_ANSWER,
  TRACER_VALID_BRIEF,
  type NamedScenarioFile,
} from "./tracer-fixtures.ts";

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

export function buildAreaScenarios(
  guildObjectives: ReturnType<typeof objectives>,
): readonly NamedScenarioFile[] {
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

  // Ids and titles have no length cap, so the messages that carry them must take any length.
  const longArea = "a".repeat(201);
  const longTitle = `Long topic ${"t".repeat(200)}`;
  const longIds = storyScenario({
    id: scenarioId("guild/area-opened-and-user-reply-carry-long-ids"),
    title:
      "An area with a 201-character id opens and tells its chief of staff, and a User reply on a topic with a 201-character title reaches the chief of staff",
    stories: [storyId("story-10")],
    origin: {
      kind: "compiled-from-config",
      config: outcomeConfig([{ id: "alpha", area: longArea }]),
    },
  })
    .open(
      "$a",
      { protocol: "area", data: { area: longArea } },
      {
        expect: {
          states: { $a: "open" },
          trail: {
            scope: "step",
            contains: [
              { kind: "message-recorded", message_kind: "area-opened", to_role: "chief-of-staff" },
            ],
          },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$a", seat: "$cos", payload: { ...openTopic, title: longTitle } },
      { bind: { $t: bindChildOn("$a", "conversation", "topic") } },
    )
    .answer(
      {
        case: "$t",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: TRACER_VALID_BRIEF,
          operation: { _tag: "AcceptScope", project: "alpha", scopeId: "v2" },
        },
      },
      { bind: { $cl: { kind: "case", protocol: "clarity", parent: "$t", index: -1 } } },
    )
    .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$cl", labels: { rung: "cheap" } })
    .answer(
      { case: "$cl", seat: "$rev", payload: CLARITY_CLEAR_ANSWER },
      { expect: { states: { $t: "waiting-on-you" } } },
    )
    .answer(
      { case: "$t", seat: "$cos", payload: { _tag: "UserReply", reply: "Ship on Thursday" } },
      {
        expect: {
          states: { $t: "talking" },
          trail: {
            scope: "step",
            contains: [
              {
                kind: "message-recorded",
                message_kind: "conversation-answered",
                to_role: "chief-of-staff",
              },
            ],
          },
        },
      },
    )
    .build();

  return [
    ...improvementScenarios(guildObjectives),
    improvementsDueProof(),
    { fileName: "area-opens-topic-only-in-its-area.scenario.json", scenario: topicInItsArea },
    { fileName: "area-opened-and-user-reply-carry-long-ids.scenario.json", scenario: longIds },
  ];
}
