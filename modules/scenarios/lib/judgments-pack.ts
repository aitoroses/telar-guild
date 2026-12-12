import type { ScenarioBuilder, TelarScenarioV1 } from "telar/scenario";
import {
  t,
  type AnyProtocol,
  type AnyTypeDef,
  type JsonObject,
  type SeatLabelsDecl,
} from "telar/spec";
import {
  choiceKind,
  engineeringText,
  judgmentProtocol,
  ladder,
  type JudgmentPolicyDef,
  type JudgmentProtocolBundle,
  type JudgmentRung,
  type LadderPolicy,
} from "telar/std";
import { testConfig } from "../../config/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import * as P from "../../protocols/index.ts";
import { scenarioId, storyId, type Partition } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

export const RELEASE_READY = {
  id: "release-ready",
  version: "1",
  outcomes: ["ready", "not-ready"] as const,
} as const;

export const RELEASE_READY_INPUT: AnyTypeDef = t.struct({ head: t.string({ nonEmpty: true }) });

export const DEFAULT_LADDER: LadderPolicy = ladder(
  [
    { role: P.reviewer, label: "cheap", threshold: 0.9 },
    { role: P.reviewer, label: "strong", threshold: 0.8 },
  ],
  { role: P.chiefOfStaff, label: "chief" },
);

export const RELEASE_INPUT = { head: "4f2a9c1" } as const;
const ANSWER_SHAPE = "release-ready-answer";
// telar fills `inputHash` with the SHA-256 of the input's canonical JSON, {"head":"4f2a9c1"}.
// The judgment scenarios fail if this differs from what the engine writes.
export const RELEASE_INPUT_HASH: string =
  "4e717cc30cb65eed693feab04bde9c5349bd15b0c6f20fbc47056d02711d6b7c";

export const RELEASE_OPEN_DATA: JsonObject = {
  question: RELEASE_READY.id,
  questionVersion: RELEASE_READY.version,
  outcomes: [...RELEASE_READY.outcomes],
  input: RELEASE_INPUT,
};

export function releaseReadyJudgment(policy: {
  readonly rungs: readonly [JudgmentRung, ...JudgmentRung[]];
  readonly policy: JudgmentPolicyDef;
}): JudgmentProtocolBundle<"release-ready", "ready" | "not-ready"> {
  return judgmentProtocol({
    question: RELEASE_READY.id,
    questionVersion: RELEASE_READY.version,
    input: RELEASE_READY_INPUT,
    rationale: engineeringText(),
    kind: choiceKind({ options: RELEASE_READY.outcomes, annotated: true }),
    rungs: policy.rungs,
    policy: policy.policy,
  });
}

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
  readonly extraProtocols: readonly AnyProtocol[];
  readonly seatLabels?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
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
            spec: P.guildInstallation(config, {
              extraProtocols: init.extraProtocols,
              ...(init.seatLabels !== undefined ? { seatLabels: init.seatLabels } : {}),
            }),
          }
        : {
            kind: "compiled-from-config",
            config,
            extraProtocols: init.extraProtocols,
            ...(init.seatLabels !== undefined ? { seatLabels: init.seatLabels } : {}),
          },
  }).world({ clockStart: "2026-01-01T00:00:00Z" });
}

const ladderBase = (id: string, title: string, story: string) =>
  judgmentStoryScenario({
    id,
    title,
    stories: [story],
    extraProtocols: [releaseReadyJudgment(DEFAULT_LADDER).protocol],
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
    .bindSeat("$strong", {
      binding: "case",
      role: "reviewer",
      case: "$j",
      labels: { rung: "strong" },
    })
    .bindSeat(
      "$chief",
      { binding: "all", role: "chief-of-staff", labels: { rung: "chief" } },
      {
        expect: {
          seatDebts: {
            $cheap: [{ case: "$j", shape: ANSWER_SHAPE }],
            $strong: [],
            $chief: [],
          },
        },
      },
    );

function story33Climbs(): TelarScenarioV1 {
  return ladderBase(
    "guild/story-33-ladder-climbs",
    "Story 33: an unsure classifier escalates and the strong rung settles before the chief of staff",
    "story-33",
  )
    .answer(
      { case: "$j", seat: "$cheap", payload: answer("ready", 0.6, 0.001) },
      {
        expect: {
          states: { $j: "asking-1" },
          seatDebts: { $cheap: [], $strong: [{ case: "$j", shape: ANSWER_SHAPE }], $chief: [] },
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
          seatDebts: { $strong: [], $chief: [] },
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
          seatDebts: { $strong: [], $chief: [] },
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
        protocol: RELEASE_READY.id,
        data: { ...RELEASE_OPEN_DATA, input: 7 },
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
