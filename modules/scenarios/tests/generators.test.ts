import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildGeneratedReleaseScenario, checkGatedReleaseScenarioArb } from "../index.ts";
import { invalidLines, telarTest } from "./telar.ts";

describe("fast-check generated scenarios through pinned telar", () => {
  it("rejects invalid ReleaseScenarioVariant before emitting a scenario (F7)", () => {
    expect(() =>
      buildGeneratedReleaseScenario({
        suffix: "edge",
        version: "1",
        ignoredVersion: "1",
        advanceMs: 0,
        cancelSecond: false,
      }),
    ).toThrow(/distinct/);
    expect(() =>
      buildGeneratedReleaseScenario({
        suffix: "edge",
        version: "$ghost",
        ignoredVersion: "1",
        advanceMs: 0,
        cancelSecond: false,
      }),
    ).toThrow(/\$-prefixed/);
  });

  it("checks 50 seeded generated check-gated release scenarios under the unit budget", () => {
    const samples = fc.sample(checkGatedReleaseScenarioArb, { seed: 20261128, numRuns: 50 });
    expect(samples).toHaveLength(50);

    const checked = telarTest(samples);
    expect(invalidLines(checked), checked.stderr).toEqual([]);
  });
});
