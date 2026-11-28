import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { invokeTelar, storyId } from "../modules/scenarios/index.ts";
import { runScenarioSuite } from "../scripts/run-suite.ts";
import { REPO_ROOT, passingStoryFixture, writeSuiteFixture } from "./suite-fixtures.ts";

const isRun = (c: readonly string[]): boolean => c[0] === "scenario" && c[1] === "run";
const isReplay = (c: readonly string[]): boolean => c[0] === "scenario" && c[1] === "replay";

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("runs each scenario with a fresh --trail plus separate replay and refuses to credit replay failures (F1)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-suite-"));
    try {
      const calls: (readonly string[])[] = [];
      const res = runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir: writeSuiteFixture(path.join(dir, "scenarios")),
        invoke: (bin, args, opts) => {
          calls.push(args);
          if (isReplay(args) && args[2] !== undefined && calls.filter(isReplay).length === 1) {
            writeFileSync(args[2], "corrupted-sqlite-trail");
          }
          return invokeTelar(bin, args, opts);
        },
      });
      const runCalls = calls.filter(isRun);
      const trails = runCalls.map((c) => c[c.indexOf("--trail") + 1]);
      expect(runCalls.length).toBe(2);
      expect(new Set(trails).size).toBe(runCalls.length);
      expect(calls.filter(isReplay).map((c) => c[2])).toEqual(trails);
      expect(runCalls[1]?.includes("--plugin") && runCalls[1].includes("guild")).toBe(true);
      expect(res.ok).toBe(false);
      expect(res.report.runs.map((r) => r.status)).toEqual(["failed", "passed"]);
      expect(res.coverage.covered).not.toContain("story-1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs the generated tracer scenarios plus the committed core and config scenarios by default", () => {
    const calls: (readonly string[])[] = [];
    let sawGuildSpecJcs = false;
    const generated = `${path.sep}.telar${path.sep}run-`;
    const res = runScenarioSuite({
      repoRoot: REPO_ROOT,
      invoke: (_bin, args) => {
        calls.push(args);
        const runArg = args.find((arg) => arg.includes(generated));
        if (runArg !== undefined && existsSync(path.join(path.dirname(runArg), "guild.spec.jcs"))) {
          sawGuildSpecJcs = true;
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    const runCalls = calls.filter(isRun);
    expect(sawGuildSpecJcs).toBe(false);
    expect(runCalls.filter((c) => c.some((arg) => arg.includes(generated))).length).toBe(9);
    expect(
      runCalls.some((c) =>
        c.at(-1)?.endsWith("scenarios/core/t3-check-gated-release.scenario.json"),
      ),
    ).toBe(true);
    expect(runCalls.filter((c) => c.includes("--plugin")).length).toBe(6);
    expect(res.coverage.summary).toContain("Story coverage: 11/64");
  });

  it("refuses a committed core scenario whose id duplicates a generated scenario even under another filename", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-dup-id-"));
    try {
      const coreDir = path.join(dir, "scenarios", "core");
      mkdirSync(coreDir, { recursive: true });
      const renamedCopy = passingStoryFixture("guild/story-1-conversation-context", [
        storyId("story-1"),
      ]);
      writeFileSync(
        path.join(coreDir, "99-renamed-copy.scenario.json"),
        JSON.stringify(renamedCopy),
      );
      expect(() => runScenarioSuite({ repoRoot: dir })).toThrow(
        /guild\/story-1-conversation-context/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
