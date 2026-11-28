import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../modules/config/index.ts";
import {
  checkGateReleaseSpec,
  parseRunReport,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
  type ScenarioV1,
  type StoryId,
} from "../modules/scenarios/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function runNode(args: readonly string[]): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const res = spawnSync(process.execPath, [...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error !== undefined) throw res.error;
  return { exitCode: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}

function passingStoryFixture(id: string, stories: readonly [StoryId, ...StoryId[]]): ScenarioV1 {
  return storyScenario({
    id: scenarioId(id),
    title: `live passing proof ${id}`,
    stories,
    origin: { kind: "compiled-from-config", config: testConfig(), spec: checkGateReleaseSpec() },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$r1",
      { protocol: "release", data: { version: "1.0.0" } },
      { states: { $r1: "boarded" } },
    )
    .worldEvent(
      { kind: "check", check: "release.ci-green", args: { version: "1.0.0" }, ok: true },
      { states: { $r1: "verified" } },
    )
    .worldEvent(
      { kind: "check", check: "release.health-ok", args: { version: "1.0.0" }, ok: true },
      { states: { $r1: "released" }, phases: { $r1: "closed" } },
    )
    .build();
}

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("runs repo core and config scenarios, writes a valid RunReport, and reports live 8/64 coverage", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-repo-"));
    try {
      const reportPath = path.join(dir, "run-report.json");
      const runRes = runNode(["scripts/run-scenarios.ts", "--report", reportPath]);
      expect(runRes.exitCode, runRes.stderr).toBe(0);
      const report = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
      expect(report.runs.length).toBeGreaterThanOrEqual(11);
      expect(report.runs.every((r) => r.status === "passed")).toBe(true);
      expect(runRes.stdout).toContain("Story coverage: 8/64");
      expect(runRes.stdout).toContain("Uncovered stories (56):");

      const gatedFail = runNode(["scripts/check-stories.ts", "--require-milestone", "A"]);
      expect(gatedFail.exitCode).toBe(1);
      expect(gatedFail.stderr).toContain("story-5");
      expect(gatedFail.stderr).toContain("story-7");
      expect(gatedFail.stderr).not.toContain("story-1");
      expect(gatedFail.stderr).not.toContain("story-4");
      expect(gatedFail.stderr).not.toContain("story-48");
      expect(gatedFail.stderr).not.toContain("story-51");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects fabricated --report gate input and gates Milestone A from live runs only (F2)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-gate-"));
    try {
      const fabricatedPath = path.join(dir, "fabricated.json");
      writeFileSync(
        fabricatedPath,
        JSON.stringify({
          format: "telar-guild.run-report/1",
          runs: [
            {
              status: "passed",
              id: "never-ran",
              partition: "core",
              stories: [
                "story-1",
                "story-2",
                "story-3",
                "story-4",
                "story-5",
                "story-6",
                "story-7",
                "story-48",
                "story-49",
                "story-50",
                "story-51",
              ],
            },
          ],
        }),
      );
      const rejectedFake = runNode([
        "scripts/check-stories.ts",
        "--report",
        fabricatedPath,
        "--require-milestone",
        "A",
      ]);
      expect(rejectedFake.exitCode).not.toBe(0);

      const liveDir = path.join(dir, "live-scenarios");
      const coreDir = path.join(liveDir, "core");
      mkdirSync(coreDir, { recursive: true });
      const firstTen: readonly [StoryId, ...StoryId[]] = [
        storyId("story-1"),
        storyId("story-2"),
        storyId("story-3"),
        storyId("story-4"),
        storyId("story-5"),
        storyId("story-6"),
        storyId("story-7"),
        storyId("story-48"),
        storyId("story-49"),
        storyId("story-50"),
      ];
      writeFileSync(
        path.join(coreDir, "01-part-a.scenario.json"),
        JSON.stringify(passingStoryFixture("live/part-a", firstTen)),
      );
      const partBPath = path.join(coreDir, "02-part-b.scenario.json");
      writeFileSync(
        partBPath,
        JSON.stringify(passingStoryFixture("live/part-b", [storyId("story-51")])),
      );
      const livePass = runNode([
        "scripts/check-stories.ts",
        "--scenarios-dir",
        liveDir,
        "--require-milestone",
        "A",
      ]);
      expect(livePass.exitCode, livePass.stderr).toBe(0);
      expect(livePass.stdout).toContain("Story coverage: 11/64");

      const failingScenario = storyScenario({
        id: scenarioId("live/part-b-fail"),
        title: "failing proof",
        stories: [storyId("story-51")],
        origin: {
          kind: "compiled-from-config",
          config: testConfig(),
          spec: checkGateReleaseSpec(),
        },
      })
        .open("$r1", { protocol: "release", data: { version: 123 } }, { result: { ok: true } })
        .build();
      writeFileSync(partBPath, JSON.stringify(failingScenario));
      const liveFail = runNode([
        "scripts/check-stories.ts",
        "--scenarios-dir",
        liveDir,
        "--require-milestone",
        "A",
      ]);
      expect(liveFail.exitCode).toBe(1);
      expect(liveFail.stdout).toContain("Story coverage: 10/64");
      expect(liveFail.stderr).toContain("story-51");
      expect(liveFail.stderr).toContain("live/part-b-fail");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects config-partition story scenarios that omit a configuration (ADR 0033)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-cfg-"));
    try {
      const noCfgDir = path.join(dir, "no-cfg-scenarios");
      mkdirSync(path.join(noCfgDir, "core"), { recursive: true });
      mkdirSync(path.join(noCfgDir, "config"), { recursive: true });
      writeFileSync(
        path.join(noCfgDir, "core", "01-ok.scenario.json"),
        JSON.stringify(passingStoryFixture("live/core-ok", [storyId("story-1")])),
      );
      const rawNoCfg = {
        ...scenario({
          id: scenarioId("live/no-cfg"),
          title: "missing config",
          spec: checkGateReleaseSpec(),
        })
          .open("$r1", { protocol: "release", data: { version: "1.0.0" } })
          .build(),
        stories: ["story-48"],
      };
      writeFileSync(
        path.join(noCfgDir, "config", "01-no-cfg.scenario.json"),
        JSON.stringify(rawNoCfg),
      );
      const rejectedNoCfg = runNode(["scripts/check-stories.ts", "--scenarios-dir", noCfgDir]);
      expect(rejectedNoCfg.exitCode).not.toBe(0);
      expect(rejectedNoCfg.stderr).toContain("ADR 0033");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
