import { createHash } from "node:crypto";
import * as Schema from "effect/Schema";
import type { ScenarioBuilder, TelarScenarioV1 } from "telar/scenario";
import { testConfig } from "../../config/index.ts";
import { canonicalJcs } from "../../primitives/index.ts";
import * as P from "../../protocols/index.ts";
import { scenarioId, storyId, type Partition } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const ReleaseInput: Schema.Struct<{ readonly head: Schema.NonEmptyString }> = Schema.Struct({
  head: Schema.NonEmptyString,
});

export const RELEASE_READY: P.Question<"ready" | "not-ready", typeof ReleaseInput.Type> =
  P.defineQuestion({
    id: P.questionId("release-ready"),
    text: P.questionText("Is this change ready to release?"),
    input: ReleaseInput,
    options: [
      { id: "ready", description: P.oneLine("The change can ship as it is") },
      { id: "not-ready", description: P.oneLine("The change needs more work before it ships") },
    ],
    requiresEvidence: false,
  });

export const DEFAULT_LADDER: P.Policy = P.ladder(
  [
    { role: "reviewer", label: P.rungLabel("cheap"), threshold: 0.9 },
    { role: "architect", label: P.rungLabel("strong"), threshold: 0.8 },
  ],
  { role: "user", label: P.rungLabel("user") },
);

export const RELEASE_INPUT = { head: "4f2a9c1" } as const;
const INPUT = RELEASE_INPUT;
const ANSWER_SHAPE = "release-ready-answer";
export const RELEASE_INPUT_HASH: string = createHash("sha256")
  .update(canonicalJcs(INPUT), "utf8")
  .digest("hex");
const answer = (option: string, probability: number, cost: number) => ({
  option,
  probability,
  cost,
  rationale: "Checked the diff against the order",
});

export function judgmentStoryScenario(init: {
  readonly id: string;
  readonly title: string;
  readonly stories: readonly [string, ...string[]];
  readonly judgments: readonly P.JudgmentProtocol[];
  readonly partition?: Partition;
}): ScenarioBuilder {
  const config = testConfig();
  const [s0, ...sRest] = init.stories.map(storyId);
  if (s0 === undefined) throw new Error(`${init.id}: no stories`);
  return storyScenario({
    id: scenarioId(init.id),
    title: init.title,
    stories: [s0, ...sRest],
    origin:
      init.partition === "config"
        ? {
            kind: "plugin-config",
            config,
            spec: P.guildInstallation(config, { judgments: init.judgments }).spec,
          }
        : { kind: "compiled-from-config", config, judgments: init.judgments },
  }).world({ clockStart: "2026-01-01T00:00:00Z" });
}

const ladderBase = (id: string, title: string, story: string) =>
  judgmentStoryScenario({
    id,
    title,
    stories: [story],
    judgments: [P.judgmentProtocol(RELEASE_READY, DEFAULT_LADDER)],
  })
    .open("$j", {
      protocol: "release-ready",
      data: { ...P.judgmentOpenData(RELEASE_READY, INPUT) },
    })
    .bindSeat("$cheap", {
      binding: "case",
      role: "reviewer",
      case: "$j",
      labels: { rung: "cheap" },
    })
    .bindSeat("$strong", { binding: "all", role: "architect", labels: { rung: "strong" } })
    .bindSeat(
      "$user",
      { binding: "all", role: "user", labels: { rung: "user" } },
      {
        expect: {
          seatDebts: {
            $cheap: [{ case: "$j", shape: ANSWER_SHAPE }],
            $strong: [],
            $user: [],
          },
        },
      },
    );

function story33Climbs(): TelarScenarioV1 {
  return ladderBase(
    "guild/story-33-ladder-climbs",
    "Story 33: an unsure classifier escalates and the strong rung settles before the User",
    "story-33",
  )
    .answer(
      { case: "$j", seat: "$cheap", payload: answer("ready", 0.6, 0.001) },
      {
        expect: {
          states: { $j: "asking-1" },
          seatDebts: { $cheap: [], $strong: [{ case: "$j", shape: ANSWER_SHAPE }], $user: [] },
        },
      },
    )
    .answer(
      { case: "$j", seat: "$strong", payload: answer("not-ready", 0.85, 0.04) },
      {
        expect: {
          states: { $j: "settled-not-ready" },
          phases: { $j: "closed" },
          data: { $j: { settled: "not-ready", settledRungIndex: 1 } },
          seatDebts: { $strong: [], $user: [] },
        },
      },
    )
    .build();
}

function story33StopsCheap(): TelarScenarioV1 {
  return ladderBase(
    "guild/story-33-ladder-stops-at-cheap-rung",
    "Story 33: a confident classifier settles at the cheap rung and nobody above it owes",
    "story-33",
  )
    .answer(
      { case: "$j", seat: "$cheap", payload: answer("ready", 0.95, 0.001) },
      {
        expect: {
          states: { $j: "settled-ready" },
          phases: { $j: "closed" },
          data: { $j: { settled: "ready", settledRungIndex: 0 } },
          seatDebts: { $strong: [], $user: [] },
        },
      },
    )
    .build();
}

function story33UnlabelledSeat(): TelarScenarioV1 {
  return ladderBase(
    "guild/story-33-unlabelled-seat-refused",
    "Story 33: a seat of the rung's role without the rung's label cannot answer it",
    "story-33",
  )
    .bindSeat("$other", { binding: "case", role: "reviewer", case: "$j" })
    .answer(
      { case: "$j", seat: "$other", payload: answer("ready", 0.95, 0.001) },
      { expect: { result: { ok: false, code: "WRONG_SEAT_LABEL" }, states: { $j: "asking-0" } } },
    )
    .answer(
      { case: "$j", seat: "$cheap", payload: answer("ready", 0.95, 0.001) },
      { expect: { states: { $j: "settled-ready" } } },
    )
    .build();
}

function story32AnswerFacts(): TelarScenarioV1 {
  const record = (
    seat: string,
    rung: number,
    option: string,
    probability: number,
    cost: number,
  ) => ({
    kind: "case-data-recorded",
    case: "$j" as const,
    field: "answers",
    mode: "append",
    value: {
      question: RELEASE_READY.id,
      questionVersion: RELEASE_READY.version,
      inputHash: RELEASE_INPUT_HASH,
      seat,
      rung,
      option,
      probability,
      cost,
    },
  });
  return ladderBase(
    "guild/story-32-answer-fact-fields",
    "Story 32: each rung answer is a fact naming the question, its version, the input and the seat",
    "story-32",
  )
    .openUnbound(
      {
        protocol: "release-ready",
        data: { ...P.judgmentOpenData(RELEASE_READY, INPUT), input: 7 },
      },
      { expect: { result: { ok: false, code: "INVALID_CASE_DATA" } } },
    )
    .answer(
      { case: "$j", seat: "$cheap", payload: answer("ready", 1.2, 0.001) },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/probability", code: "out-of-range" }],
          },
          states: { $j: "asking-0" },
        },
      },
    )
    .answer(
      {
        case: "$j",
        seat: "$cheap",
        payload: { ...answer("ready", 0.6, 0.001), rationale: "x".repeat(2001) },
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/rationale", code: "too-long" }],
          },
          states: { $j: "asking-0" },
        },
      },
    )
    .answer(
      { case: "$j", seat: "$cheap", payload: answer("ready", 0.6, 0.001) },
      {
        expect: { trail: { scope: "step", contains: [record("$cheap", 0, "ready", 0.6, 0.001)] } },
      },
    )
    .answer(
      { case: "$j", seat: "$strong", payload: answer("ready", 0.85, 0.04) },
      {
        expect: {
          states: { $j: "settled-ready" },
          trail: { scope: "step", contains: [record("$strong", 1, "ready", 0.85, 0.04)] },
        },
      },
    )
    .build();
}

export function buildJudgmentScenarios(): readonly NamedScenarioFile[] {
  return [
    { fileName: "20-story-33-ladder-climbs.scenario.json", scenario: story33Climbs() },
    { fileName: "21-story-33-ladder-stops-cheap.scenario.json", scenario: story33StopsCheap() },
    { fileName: "22-story-33-unlabelled-seat.scenario.json", scenario: story33UnlabelledSeat() },
    { fileName: "23-story-32-answer-fact-fields.scenario.json", scenario: story32AnswerFacts() },
  ];
}
