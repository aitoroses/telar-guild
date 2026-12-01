import { describe, expect, it } from "vitest";
import { buildAckScenarios } from "../index.ts";

describe("T9 ack scenarios", () => {
  it("exposes explicit step ids on the Story 43 miss scenario", () => {
    const miss = buildAckScenarios().find(
      (item) => item.scenario.id === "guild/story-43-miss-fires-once",
    );
    expect(miss?.scenario.steps.map((s) => s.note ?? "")).toEqual(
      expect.arrayContaining(["[id:clock-miss-1]", "[id:clock-miss-2]", "[id:clock-silence-24h]"]),
    );
  });
});
