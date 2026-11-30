import * as Schema from "effect/Schema";
import type { TelarScenarioV1 } from "telar/scenario";
import * as P from "../../protocols/index.ts";
import { judgmentStoryScenario, RELEASE_INPUT, RELEASE_READY } from "./judgments-pack.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const label = P.rungLabel;
const MAJORITY = P.majority(
  [
    { role: "reviewer", label: label("cheap"), threshold: 0.7 },
    { role: "architect", label: label("medium"), threshold: 0.7 },
    { role: "architect", label: label("strong"), threshold: 0.7 },
  ],
  { role: "user", label: label("user") },
  2,
);

const EffortInput: Schema.Struct<{ readonly order: Schema.NonEmptyString }> = Schema.Struct({
  order: Schema.NonEmptyString,
});
const EFFORT = P.defineScore({
  id: P.questionId("effort"),
  text: P.questionText("How much effort does this order take, from 0 to 10?"),
  input: EffortInput,
  scale: { min: 0, max: 10 },
  rungs: [
    { role: "reviewer", label: label("first") },
    { role: "architect", label: label("second") },
  ],
  last: { role: "user", label: label("user") },
  spread: 2,
});
const SHAPE = "effort-answer";

const choice = (option: string, probability: number) => ({
  option,
  probability,
  cost: 0.01,
  rationale: "Read the change and the order",
});
const scored = (score: number) => ({ score, cost: 0.01, rationale: "Compared with past orders" });

function story34(): TelarScenarioV1 {
  return judgmentStoryScenario({
    id: "guild/story-34-majority-replaces-ladder",
    title: "Story 34: the same question under a majority policy settles once two seats agree",
    stories: ["story-34"],
    judgments: [P.judgmentProtocol(RELEASE_READY, MAJORITY)],
    partition: "config",
  })
    .open("$j", {
      protocol: "release-ready",
      data: { ...P.judgmentOpenData(RELEASE_READY, RELEASE_INPUT) },
    })
    .bindSeat("$cheap", {
      binding: "case",
      role: "reviewer",
      case: "$j",
      labels: { rung: "cheap" },
    })
    .bindSeat("$medium", { binding: "all", role: "architect", labels: { rung: "medium" } })
    .bindSeat("$user", { binding: "all", role: "user", labels: { rung: "user" } })
    .answer(
      { case: "$j", seat: "$cheap", payload: choice("ready", 0.9) },
      { expect: { states: { $j: "asking-1" } } },
    )
    .answer(
      { case: "$j", seat: "$medium", payload: choice("ready", 0.8) },
      {
        expect: {
          states: { $j: "settled-ready" },
          data: { $j: { settled: "ready", settledRungIndex: 1 } },
          seatDebts: { $user: [] },
        },
      },
    )
    .build();
}

const scoreBase = (id: string, title: string) =>
  judgmentStoryScenario({
    id,
    title,
    stories: ["story-36"],
    judgments: [P.scoreProtocol(EFFORT)],
    partition: "config",
  })
    .open("$s", {
      protocol: "effort",
      data: { ...P.scoreOpenData(EFFORT, { order: "Add retries" }) },
    })
    .bindSeat("$first", {
      binding: "case",
      role: "reviewer",
      case: "$s",
      labels: { rung: "first" },
    })
    .bindSeat("$second", { binding: "all", role: "architect", labels: { rung: "second" } })
    .bindSeat("$user", { binding: "all", role: "user", labels: { rung: "user" } })
    .answer(
      { case: "$s", seat: "$first", payload: scored(11) },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/score", code: "out-of-range" }],
          },
        },
      },
    );

function story36Decided(): TelarScenarioV1 {
  return scoreBase(
    "guild/story-36-score-settles-on-disagreement",
    "Story 36: scores that disagree climb to the last rung, which decides",
  )
    .answer(
      { case: "$s", seat: "$first", payload: { ...scored(2), rationale: "x".repeat(2001) } },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/rationale", code: "too-long" }],
          },
          states: { $s: "asking-0" },
        },
      },
    )
    .answer(
      { case: "$s", seat: "$first", payload: scored(2) },
      {
        expect: {
          states: { $s: "asking-1" },
          seatDebts: { $second: [{ case: "$s", shape: SHAPE }], $user: [] },
        },
      },
    )
    .answer(
      { case: "$s", seat: "$second", payload: scored(9) },
      {
        expect: {
          states: { $s: "asking-2" },
          seatDebts: { $user: [{ case: "$s", shape: SHAPE }] },
        },
      },
    )
    .answer(
      { case: "$s", seat: "$user", payload: scored(5) },
      { expect: { states: { $s: "settled-decided" }, data: { $s: { settledRungIndex: 2 } } } },
    )
    .build();
}

function story36Agreed(): TelarScenarioV1 {
  return scoreBase(
    "guild/story-36-score-agrees-within-spread",
    "Story 36: two scores within the spread agree at the second rung",
  )
    .answer(
      { case: "$s", seat: "$first", payload: scored(4) },
      { expect: { states: { $s: "asking-1" } } },
    )
    .answer(
      { case: "$s", seat: "$second", payload: scored(5) },
      {
        expect: {
          states: { $s: "settled-agreed" },
          data: { $s: { settled: "agreed", settledRungIndex: 1 } },
          seatDebts: { $user: [] },
        },
      },
    )
    .build();
}

export function buildJudgmentConfigScenarios(): readonly NamedScenarioFile[] {
  return [
    { fileName: "20-story-34-majority.scenario.json", scenario: story34() },
    { fileName: "21-story-36-score-decided.scenario.json", scenario: story36Decided() },
    { fileName: "22-story-36-score-agreed.scenario.json", scenario: story36Agreed() },
  ];
}
