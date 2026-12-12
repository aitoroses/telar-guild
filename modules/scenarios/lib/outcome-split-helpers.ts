import type { ScenarioBuilder } from "telar/scenario";
import {
  DESIGN_SIZE_EVIDENCE,
  LARGE_DESIGN,
  PROOF_REF,
  bindChild,
  cheapSeat,
  judgeAnswer,
  type outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";

export const SCHEMA_DECISION = {
  decision: "Every part reads requests through the typed schema boundary",
  why: "Part one moved validation to the boundary, so later parts must not validate again",
  evidence: [{ kind: "case", id: "part-one-built", title: "Part one Built decisions" }],
} as const;
export const WIRING_DECISION = {
  decision: "Runtime wiring keeps the legacy decoder behind a flag until part two closes",
  why: "Rollback needs the old path while part two is open",
  evidence: [],
} as const;

export const TEST_FINDINGS: readonly [
  { readonly test: typeof PROOF_REF; readonly kind: "duplicate"; readonly reason: string },
  { readonly test: typeof PROOF_REF; readonly kind: "forbidden-state"; readonly reason: string },
] = [
  { test: PROOF_REF, kind: "duplicate", reason: "Duplicates the main acceptance proof" },
  { test: PROOF_REF, kind: "forbidden-state", reason: "Asserts an impossible negative state" },
];
export const PART_ONE_REVIEW: {
  readonly _tag: "Ready";
  readonly findings: readonly [];
  readonly testFindings: typeof TEST_FINDINGS;
  readonly priorResolutions: readonly [];
} = {
  _tag: "Ready",
  findings: [],
  testFindings: TEST_FINDINGS,
  priorResolutions: [],
};

export function startDesignSplit(
  id: string,
  title: string,
  stories: readonly [string, ...string[]],
  config: ReturnType<typeof outcomeConfig>,
  project: string,
): ScenarioBuilder<
  { readonly $o1: "outcome"; readonly $ds: "design-size" },
  {
    readonly $lead: "lead";
    readonly $builder: "builder";
    readonly $architect: "architect";
    readonly $ds_cheap: "reviewer";
  }
> {
  const [s0, ...sRest] = stories.map(storyId);
  if (s0 === undefined) throw new Error(`${id}: no stories`);
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [s0, ...sRest],
    origin: { kind: "compiled-from-config", config },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: project,
        data: {
          project,
          title,
          doneWhen: "All split parts closed",
          subtraction: "Remove superseded legacy module",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: project,
    })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...LARGE_DESIGN } },
      {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds_cheap", cheapSeat("$ds"))
    .answer(
      { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("split", DESIGN_SIZE_EVIDENCE) },
      { expect: { states: { $ds: "settled-split", $o1: "splitting" } } },
    );
}
