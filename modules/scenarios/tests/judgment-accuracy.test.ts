import path from "node:path";
import { describe, expect, it } from "vitest";
import * as P from "../../protocols/index.ts";
import { judgmentAccuracy } from "../../queries/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  resolvePinnedTelarBin,
  runScenarioWithTrail,
  STORY_35_ACCURACY,
  story35OverrideAuthority,
  type ScenarioV1,
} from "../index.ts";

const THEN = "then" as const;
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const inlineSpec = (s: ScenarioV1 | undefined): P.TelarSpecV1 => {
  if (typeof s?.spec !== "object") throw new Error(`${s?.id ?? "scenario"} has no inline spec`);
  return s.spec;
};

const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

describe("judgmentAccuracy on story 35's trail", () => {
  it("counts a contradicted prediction as labelled and wrong, and one with no override as unlabelled", () => {
    const rows = runScenarioWithTrail(
      story35OverrideAuthority(),
      (trail) => judgmentAccuracy.run(trail),
      { bin, repoRoot: REPO_ROOT },
    );
    expect(rows).toEqual(STORY_35_ACCURACY);
    expect(rows[0]).toMatchObject({ rung: 0, labelled: 1, correct: 0, unlabelled: 1, accuracy: 0 });
  });
});

describe("judgmentAccuracy and unrelated cases", () => {
  it("ignores a later closed case of another protocol whose data names the judgment", () => {
    const s = story35OverrideAuthority();
    const spec = inlineSpec(s);
    const step = spec.protocols["release-ready-override"]?.steps.find(
      (x) => x.name === "override-0-architect",
    );
    if (step === undefined) throw new Error("story 35 has no override-0-architect step");
    const [pending, done] = [P.stateName("pending"), P.stateName("done")];
    const followup = P.protocolDecl({
      states: [pending, done],
      start: pending,
      final: [done],
      data: P.schemaName("followup-data"),
      steps: [{ ...step, name: P.stepName("followup-reply"), from: pending, to: done, [THEN]: [] }],
    });
    const scenario: ScenarioV1 = {
      ...s,
      spec: {
        ...spec,
        schemas: {
          ...spec.schemas,
          "followup-data": P.structSchema({
            judgment: { schema: P.stringSchema({ nonEmpty: true }) },
          }),
        },
        protocols: { ...spec.protocols, followup },
      },
      steps: [
        ...s.steps,
        { input: { kind: "open", protocol: "followup", data: { judgment: "$j1" }, as: "f" } },
        {
          input: {
            kind: "answer",
            case: "$f",
            seat: "$mid",
            payload: { option: "ready", rationale: "Read the followup" },
          },
          expect: { phases: { $f: "closed" } },
        },
      ],
    };
    const rows = runScenarioWithTrail(scenario, (trail) => judgmentAccuracy.run(trail), {
      bin,
      repoRoot: REPO_ROOT,
    });
    expect(rows).toEqual(STORY_35_ACCURACY);
  });
});

describe("guild/story-35-single-rung-override-refused", () => {
  it("is in the judgments pack, and its spec has no override protocol to open", () => {
    const overridePack = GENERATED_SCENARIO_PACKS.find((p) => p.name === "judgments-override");
    expect(overridePack).toBeDefined();
    const items = overridePack?.build() ?? [];
    const single = items.find(
      (i) => i.scenario.id === "guild/story-35-single-rung-override-refused",
    );
    expect(inlineSpec(single?.scenario).protocols["release-ready"]).toBeDefined();
    expect(inlineSpec(single?.scenario).protocols["release-ready-override"]).toBeUndefined();
    expect(
      inlineSpec(story35OverrideAuthority()).protocols["release-ready-override"],
    ).toBeDefined();
  });
});
