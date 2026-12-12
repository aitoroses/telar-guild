import type { TelarScenarioV1 } from "telar/scenario";
import { t } from "telar/spec";
import * as P from "../../protocols/index.ts";
import {
  judgmentStoryScenario,
  RELEASE_OPEN_DATA,
  RELEASE_READY,
  releaseReadyJudgment,
} from "./judgments-pack.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const MAJORITY = P.majorityPolicy(
  [
    { role: P.reviewer, label: "cheap", threshold: 0.7 },
    { role: P.reviewer, label: "medium", threshold: 0.7 },
    { role: P.reviewer, label: "strong", threshold: 0.7 },
  ],
  { role: P.chiefOfStaff, label: "chief" },
  2,
);

const EFFORT = P.scoreJudgment({
  question: "effort",
  questionVersion: "1",
  input: t.struct({ order: t.string({ nonEmpty: true }) }),
  scale: { min: 0, max: 10 },
  rungs: [
    { role: P.reviewer, label: "first" },
    { role: P.reviewer, label: "second" },
  ],
  last: { role: P.chiefOfStaff, label: "chief" },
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
    extraProtocols: [releaseReadyJudgment(MAJORITY).protocol],
    seatLabels: { reviewer: { rung: ["medium", "strong"] } },
    partition: "config",
  })
    .open("$j", {
      protocol: RELEASE_READY.id,
      data: RELEASE_OPEN_DATA,
    })
    .bindSeat("$cheap", {
      binding: "case",
      role: "reviewer",
      case: "$j",
      labels: { rung: "cheap" },
    })
    .bindSeat("$medium", {
      binding: "case",
      role: "reviewer",
      case: "$j",
      labels: { rung: "medium" },
    })
    .bindSeat("$chief", { binding: "all", role: "chief-of-staff", labels: { rung: "chief" } })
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
          seatDebts: { $chief: [] },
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
    extraProtocols: [EFFORT.protocol],
    seatLabels: {
      reviewer: { rung: ["first", "second"] },
    },
    partition: "config",
  })
    .open("$s", {
      protocol: "effort",
      data: {
        question: "effort",
        questionVersion: "1",
        outcomes: [...P.SCORE_OUTCOMES],
        input: { order: "Add retries" },
      },
    })
    .bindSeat("$first", {
      binding: "case",
      role: "reviewer",
      case: "$s",
      labels: { rung: "first" },
    })
    .bindSeat("$second", {
      binding: "case",
      role: "reviewer",
      case: "$s",
      labels: { rung: "second" },
    })
    .bindSeat("$chief", { binding: "all", role: "chief-of-staff", labels: { rung: "chief" } })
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
          seatDebts: { $second: [{ case: "$s", shape: SHAPE }], $chief: [] },
        },
      },
    )
    .answer(
      { case: "$s", seat: "$second", payload: scored(9) },
      {
        expect: {
          states: { $s: "asking-2" },
          seatDebts: { $chief: [{ case: "$s", shape: SHAPE }] },
        },
      },
    )
    .answer(
      { case: "$s", seat: "$chief", payload: scored(5) },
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
          seatDebts: { $chief: [] },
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
