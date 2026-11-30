import type { TelarSpecV1 } from "telar/spec";
import { describe, expect, it } from "vitest";
import {
  buildJudgmentOverrideScenarios,
  story35OverrideAuthority,
  type TelarScenarioV1,
} from "../index.ts";

const inlineSpec = (s: TelarScenarioV1 | undefined): TelarSpecV1 => {
  if (typeof s?.spec !== "object") throw new Error(`${s?.id ?? "scenario"} has no inline spec`);
  return s.spec;
};

describe("guild/story-35-single-rung-override-refused", () => {
  it("is in the judgments pack, and its spec has no override protocol to open", () => {
    const single = buildJudgmentOverrideScenarios().find(
      (i) => i.scenario.id === "guild/story-35-single-rung-override-refused",
    );
    expect(inlineSpec(single?.scenario).protocols["release-ready"]).toBeDefined();
    expect(inlineSpec(single?.scenario).protocols["release-ready-override"]).toBeUndefined();
    expect(
      inlineSpec(story35OverrideAuthority()).protocols["release-ready-override"],
    ).toBeDefined();
  });
});
