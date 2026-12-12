import type { TelarScenarioV1 } from "telar/scenario";
import type { ProtocolDecl, TelarSpecV1 } from "telar/spec";
import {
  engineeringText,
  judgmentAccuracy,
  judgmentOverrideProtocol,
  ladder,
  type JudgmentAccuracyRow,
  type LadderPolicy,
} from "telar/std";
import * as P from "../../protocols/index.ts";
import {
  judgmentStoryScenario,
  RELEASE_INPUT_HASH,
  RELEASE_OPEN_DATA,
  RELEASE_READY,
  releaseReadyJudgment,
} from "./judgments-pack.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const CHIEF = { role: P.chiefOfStaff, label: "chief" } as const;
const FOUR_RUNGS: LadderPolicy = ladder(
  [
    { role: P.reviewer, label: "cheap", threshold: 0.9 },
    { role: P.reviewer, label: "mid", threshold: 0.8 },
    { role: P.reviewer, label: "strong", threshold: 0.8 },
  ],
  CHIEF,
);
const OVERRIDE = "release-ready-override";
const judgment = {
  protocol: RELEASE_READY.id,
  data: RELEASE_OPEN_DATA,
};
const override = (j: string) => ({ protocol: OVERRIDE, data: { judgment: j } });
const choice = (option: string, probability: number) => ({
  option,
  probability,
  cost: 0.01,
  rationale: "Read the change",
});
const verdict = (option: string) => ({ option, rationale: "Ran the release checklist" });

const row = (rung: number, labelled: number, correct: number, unlabelled: number) => ({
  question: RELEASE_READY.id,
  questionVersion: RELEASE_READY.version,
  rung,
  labelled,
  correct,
  unlabelled,
  accuracy: labelled === 0 ? null : correct / labelled,
});
export const STORY_35_ACCURACY: readonly (JudgmentAccuracyRow &
  Readonly<Record<string, unknown>>)[] = [row(0, 1, 0, 1), row(1, 1, 1, 0)];

export function story35OverrideAuthority(): TelarScenarioV1 {
  const bundle = releaseReadyJudgment(FOUR_RUNGS);
  const overrideProto = judgmentOverrideProtocol({
    question: RELEASE_READY.id,
    outcomes: RELEASE_READY.outcomes,
    rungs: FOUR_RUNGS.rungs,
    rationale: engineeringText(),
  });
  if (overrideProto === undefined) throw new Error("FOUR_RUNGS must produce an override protocol");
  return judgmentStoryScenario({
    id: "guild/story-35-override-authority",
    title: "Story 35: only a higher rung overrides, and the latest override is the truth",
    stories: ["story-35"],
    extraProtocols: [bundle.protocol, overrideProto],
    seatLabels: { reviewer: { rung: ["mid", "strong"] } },
  })
    .bindSeat("$chief", { binding: "all", role: "chief-of-staff", labels: { rung: "chief" } })
    .open("$j1", judgment)
    .bindSeat("$r1", { binding: "case", role: "reviewer", case: "$j1", labels: { rung: "cheap" } })
    .answer(
      { case: "$j1", seat: "$r1", payload: choice("ready", 0.95) },
      { expect: { states: { $j1: "settled-ready" }, phases: { $j1: "closed" } } },
    )
    .open("$o1", override("$j1"), { expect: { states: { $o1: "overriding-0" } } })
    .bindSeat("$mid_o1", {
      binding: "case",
      role: "reviewer",
      case: "$o1",
      labels: { rung: "mid" },
    })
    .answer(
      {
        case: "$o1",
        seat: "$mid_o1",
        payload: { ...verdict("ready"), rationale: "x".repeat(2001) },
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/rationale", code: "too-long" }],
          },
          states: { $o1: "overriding-0" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$mid_o1", payload: verdict("ready") },
      { expect: { states: { $o1: "overridden" }, phases: { $o1: "closed" } } },
    )
    .open("$o2", override("$j1"), { expect: { states: { $o2: "overriding-0" } } })
    .bindSeat("$strong_o2", {
      binding: "case",
      role: "reviewer",
      case: "$o2",
      labels: { rung: "strong" },
    })
    .answer(
      { case: "$o2", seat: "$strong_o2", payload: verdict("not-ready") },
      { expect: { states: { $o2: "overridden" }, data: { $o2: { option: "not-ready" } } } },
    )
    .open("$j2", judgment)
    .bindSeat("$r2", { binding: "case", role: "reviewer", case: "$j2", labels: { rung: "cheap" } })
    .bindSeat("$mid_j2", {
      binding: "case",
      role: "reviewer",
      case: "$j2",
      labels: { rung: "mid" },
    })
    .answer({ case: "$j2", seat: "$r2", payload: choice("ready", 0.6) })
    .answer(
      { case: "$j2", seat: "$mid_j2", payload: choice("ready", 0.85) },
      { expect: { states: { $j2: "settled-ready" }, data: { $j2: { settledRungIndex: 1 } } } },
    )
    .open("$o3", override("$j2"), { expect: { states: { $o3: "overriding-1" } } })
    .bindSeat("$mid_o3", {
      binding: "case",
      role: "reviewer",
      case: "$o3",
      labels: { rung: "mid" },
    })
    .bindSeat("$strong_o3", {
      binding: "case",
      role: "reviewer",
      case: "$o3",
      labels: { rung: "strong" },
    })
    .answer(
      { case: "$o3", seat: "$mid_o3", payload: verdict("not-ready") },
      {
        expect: {
          result: { ok: false, code: "WRONG_SEAT_LABEL" },
          states: { $o3: "overriding-1" },
        },
      },
    )
    .answer(
      { case: "$o3", seat: "$strong_o3", payload: verdict("ready") },
      { expect: { states: { $o3: "overridden" } } },
    )
    .open("$j3", judgment)
    .bindSeat("$r3", { binding: "case", role: "reviewer", case: "$j3", labels: { rung: "cheap" } })
    .bindSeat("$mid_j3", {
      binding: "case",
      role: "reviewer",
      case: "$j3",
      labels: { rung: "mid" },
    })
    .bindSeat("$strong_j3", {
      binding: "case",
      role: "reviewer",
      case: "$j3",
      labels: { rung: "strong" },
    })
    .answer({ case: "$j3", seat: "$r3", payload: choice("ready", 0.5) })
    .answer({ case: "$j3", seat: "$mid_j3", payload: choice("ready", 0.5) })
    .answer({ case: "$j3", seat: "$strong_j3", payload: choice("ready", 0.5) })
    .answer(
      { case: "$j3", seat: "$chief", payload: choice("not-ready", 0.5) },
      { expect: { states: { $j3: "settled-not-ready" }, data: { $j3: { settledRungIndex: 3 } } } },
    )
    .openUnbound(override("$j3"), { expect: { result: { ok: false, code: "NO_DECISION" } } })
    .open("$j4", judgment)
    .bindSeat("$r4", { binding: "case", role: "reviewer", case: "$j4", labels: { rung: "cheap" } })
    .answer(
      { case: "$j4", seat: "$r4", payload: choice("ready", 0.95) },
      { expect: { states: { $j4: "settled-ready" } } },
    )
    .build();
}

export const SINGLE_RUNG: LadderPolicy = ladder([], CHIEF);

export function story35SingleRung(): TelarScenarioV1 {
  const answered = {
    kind: "case-data-recorded",
    case: "$j" as const,
    field: "answers",
    mode: "append",
    value: {
      question: RELEASE_READY.id,
      questionVersion: RELEASE_READY.version,
      inputHash: RELEASE_INPUT_HASH,
      seat: "$chief",
      rung: 0,
      option: "ready",
      probability: 0.7,
      cost: 0.01,
    },
  };
  const bundle = releaseReadyJudgment(SINGLE_RUNG);
  const overrideProto = judgmentOverrideProtocol({
    question: RELEASE_READY.id,
    outcomes: RELEASE_READY.outcomes,
    rungs: SINGLE_RUNG.rungs,
    rationale: engineeringText(),
  });
  return judgmentStoryScenario({
    id: "guild/story-35-single-rung-override-refused",
    title: "Story 35: a one-rung judgment has no higher rung, so it has no override protocol",
    stories: ["story-35"],
    extraProtocols:
      overrideProto === undefined ? [bundle.protocol] : [bundle.protocol, overrideProto],
  })
    .bindSeat("$chief", { binding: "all", role: "chief-of-staff", labels: { rung: "chief" } })
    .open("$j", judgment)
    .answer(
      { case: "$j", seat: "$chief", payload: choice("ready", 0.7) },
      {
        expect: {
          states: { $j: "settled-ready" },
          phases: { $j: "closed" },
          data: { $j: { settled: "ready", settledRungIndex: 0 } },
          trail: { scope: "step", contains: [answered] },
        },
      },
    )
    .build();
}

const THEN = "then" as const;

const inlineSpec = (s: TelarScenarioV1): TelarSpecV1 => {
  if (typeof s.spec !== "object") throw new Error(`${s.id} has no inline spec`);
  return s.spec;
};

export function story35UnrelatedCase(): TelarScenarioV1 {
  const s = story35OverrideAuthority();
  const spec = inlineSpec(s);
  const step = spec.protocols["release-ready-override"]?.steps.find(
    (x) => x.name === "override-0-reviewer",
  );
  if (step === undefined) throw new Error("story 35 has no override-0-reviewer step");
  const followup: ProtocolDecl = {
    states: ["pending", "done"],
    start: "pending",
    final: ["done"],
    data: "followup-data",
    children: [],
    steps: [{ ...step, name: "followup-reply", from: "pending", to: "done", [THEN]: [] }],
  };
  return {
    ...s,
    id: "guild/story-35-unrelated-case",
    title:
      "Story 35: judgment accuracy ignores a later closed case of another protocol that names the judgment",
    spec: {
      ...spec,
      schemas: {
        ...spec.schemas,
        "followup-data": {
          kind: "struct",
          fields: { judgment: { schema: { kind: "string", nonEmpty: true } } },
        },
      },
      protocols: { ...spec.protocols, followup },
    },
    steps: [
      ...s.steps,
      { input: { kind: "open", protocol: "followup", data: { judgment: "$j1" }, as: "f" } },
      {
        input: {
          kind: "bind-seat",
          binding: "case",
          role: "reviewer",
          case: "$f",
          labels: { rung: "mid" },
          as: "mid_f",
        },
      },
      {
        input: {
          kind: "answer",
          case: "$f",
          seat: "$mid_f",
          payload: { option: "ready", rationale: "Read the followup" },
        },
        expect: { phases: { $f: "closed" } },
      },
    ],
  };
}

export function buildJudgmentOverrideScenarios(): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "24-story-35-override-authority.scenario.json",
      scenario: story35OverrideAuthority(),
      queryProofs: [{ view: judgmentAccuracy, rows: STORY_35_ACCURACY }],
    },
    {
      fileName: "26-story-35-unrelated-case.scenario.json",
      scenario: story35UnrelatedCase(),
      queryProofs: [{ view: judgmentAccuracy, rows: STORY_35_ACCURACY }],
    },
    {
      fileName: "25-story-35-single-rung-override-refused.scenario.json",
      scenario: story35SingleRung(),
    },
  ];
}
