import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { invokeTelar } from "../modules/scenarios/index.ts";
import { runScenarioSuite } from "../scripts/run-suite.ts";
import { REPO_ROOT } from "./script-process.ts";

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("runs each scenario with a fresh --trail plus separate replay and refuses to credit replay failures (F1)", () => {
    const calls: (readonly string[])[] = [];
    const res = runScenarioSuite({
      repoRoot: REPO_ROOT,
      invoke: (bin, args, opts) => {
        calls.push(args);
        if (args[0] === "scenario" && args[1] === "replay" && args[2] !== undefined) {
          if (calls.filter((c) => c[0] === "scenario" && c[1] === "replay").length === 1) {
            writeFileSync(args[2], "corrupted-sqlite-trail");
          }
        }
        return invokeTelar(bin, args, opts);
      },
    });
    const runCalls = calls.filter((c) => c[0] === "scenario" && c[1] === "run");
    const replayCalls = calls.filter((c) => c[0] === "scenario" && c[1] === "replay");
    const trails = runCalls.map((c) => c[c.indexOf("--trail") + 1]);
    expect(runCalls.length).toBeGreaterThanOrEqual(16);
    expect(runCalls.every((c) => c.includes("--trail"))).toBe(true);
    expect(
      runCalls.filter((c) => c.some((arg) => arg.includes(`${path.sep}.telar${path.sep}run-`)))
        .length,
    ).toBe(9);
    expect(new Set(trails).size).toBe(runCalls.length);
    expect(replayCalls.map((c) => c[2])).toEqual(trails);
    expect(runCalls.some((c) => c.includes("--plugin") && c.includes("guild"))).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.report.runs[0]?.status).toBe("failed");
    expect(res.coverage.covered).not.toContain("story-1");
  });
});
