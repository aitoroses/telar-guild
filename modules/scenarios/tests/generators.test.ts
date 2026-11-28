import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  buildGeneratedReleaseScenario,
  checkGatedReleaseScenarioArb,
  invokeTelar,
  resolvePinnedTelarBin,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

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
    ).toThrow(/steps\[0\]\.expect\.data\.\$r1\.version/);
  });

  it("checks and executes 50 seeded generated check-gated release scenarios under the unit budget", () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const samples = fc.sample(checkGatedReleaseScenarioArb, { seed: 20261128, numRuns: 50 });
    expect(samples).toHaveLength(50);

    const dir = mkdtempSync(path.join(tmpdir(), "telar-gen-50-"));
    try {
      const files = samples.map((item, index) => {
        const filePath = path.join(dir, `gen-${String(index).padStart(2, "0")}.scenario.json`);
        writeFileSync(filePath, JSON.stringify(item));
        return filePath;
      });
      const checked = invokeTelar(bin, ["check", "scenario", ...files]);
      expect(checked.exitCode, checked.stderr).toBe(0);
      const ran = invokeTelar(bin, ["scenario", "run", ...files]);
      expect(ran.exitCode, ran.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
