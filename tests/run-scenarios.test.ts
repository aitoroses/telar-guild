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
  type StoryId,
} from "../modules/scenarios/index.ts";
import { passingStoryFixture, runNode, writeSuiteFixture } from "./suite-fixtures.ts";

const MILESTONE_A_STORIES: readonly [StoryId, ...StoryId[]] = [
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
  storyId("story-51"),
];

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("runs core and config scenarios, writes a valid RunReport, and reports live coverage", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-run-"));
    try {
      const scenariosDir = writeSuiteFixture(path.join(dir, "scenarios"));
      const reportPath = path.join(dir, "run-report.json");
      const runRes = runNode([
        "scripts/run-scenarios.ts",
        "--scenarios-dir",
        scenariosDir,
        "--report",
        reportPath,
      ]);
      expect(runRes.exitCode, runRes.stderr).toBe(0);
      const report = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
      expect(report.runs.map((r) => [r.partition, r.status])).toEqual([
        ["core", "passed"],
        ["config", "passed"],
      ]);
      expect(runRes.stdout.match(/^PASSED .*replay ok\)$/gm)?.length ?? 0).toBe(report.runs.length);
      expect(runRes.stdout).toContain("Story coverage: 2/64");
      expect(runRes.stdout).toContain("Uncovered stories (62):");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 1 with --require-milestone A when the fixture is below Milestone A", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-run-below-"));
    try {
      const scenariosDir = writeSuiteFixture(path.join(dir, "scenarios"));
      const reportPath = path.join(dir, "run-report.json");
      const runRes = runNode([
        "scripts/run-scenarios.ts",
        "--scenarios-dir",
        scenariosDir,
        "--report",
        reportPath,
        "--require-milestone",
        "A",
      ]);
      expect(runRes.exitCode).toBe(1);
      const report = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
      expect(report.runs.map((r) => [r.partition, r.status])).toEqual([
        ["core", "passed"],
        ["config", "passed"],
      ]);
      expect(runRes.stdout).toContain("Story coverage: 2/64");
      expect(runRes.stderr).toContain("Missing stories for milestone A:");
      expect(runRes.stderr).toContain("story-2");
      expect(runRes.stderr).toContain("story-48");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 0 with --require-milestone A when every Milestone A story passes", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-run-met-"));
    try {
      const scenariosDir = path.join(dir, "scenarios");
      const coreDir = path.join(scenariosDir, "core");
      mkdirSync(coreDir, { recursive: true });
      writeFileSync(
        path.join(coreDir, "01-milestone-a.scenario.json"),
        JSON.stringify(passingStoryFixture("fixture/milestone-a", MILESTONE_A_STORIES)),
      );
      const reportPath = path.join(dir, "run-report.json");
      const runRes = runNode([
        "scripts/run-scenarios.ts",
        "--scenarios-dir",
        scenariosDir,
        "--report",
        reportPath,
        "--require-milestone",
        "A",
      ]);
      expect(runRes.exitCode, runRes.stderr).toBe(0);
      const report = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
      expect(report.runs.map((r) => [r.partition, r.status])).toEqual([["core", "passed"]]);
      expect(runRes.stdout.match(/^PASSED .*replay ok\)$/gm)?.length ?? 0).toBe(report.runs.length);
      expect(runRes.stdout).toContain("Story coverage: 11/64");
      expect(runRes.stderr).not.toContain("Missing stories for milestone");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ignores pre-existing fabricated --report contents, fails on failing live stories, and rejects config scenarios without config (F2/F33/ADR 0033)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-gate-"));
    try {
      const coreDir = path.join(dir, "scenarios", "core");
      mkdirSync(coreDir, { recursive: true });
      const firstTen: readonly [StoryId, ...StoryId[]] = [
        MILESTONE_A_STORIES[0],
        ...MILESTONE_A_STORIES.slice(1, 10),
      ];
      writeFileSync(
        path.join(coreDir, "01-part-a.scenario.json"),
        JSON.stringify(passingStoryFixture("live/part-a", firstTen)),
      );
      const failingScenario = storyScenario({
        id: scenarioId("live/part-b-fail"),
        title: "failing proof",
        stories: [storyId("story-51")],
        origin: { kind: "compiled-from-config", config: testConfig() },
      })
        .open(
          "$c1",
          { protocol: "conversation", data: { title: 123 } },
          { expect: { result: { ok: true } } },
        )
        .build();
      writeFileSync(path.join(coreDir, "02-part-b.scenario.json"), JSON.stringify(failingScenario));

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
              stories: MILESTONE_A_STORIES,
            },
          ],
        }),
      );
      const liveFail = runNode([
        "scripts/run-scenarios.ts",
        "--scenarios-dir",
        path.join(dir, "scenarios"),
        "--report",
        fabricatedPath,
        "--require-milestone",
        "A",
      ]);
      expect(liveFail.exitCode).toBe(1);
      expect(liveFail.stdout).toContain("Story coverage: 10/64");
      expect(liveFail.stderr).toContain("story-51");
      expect(liveFail.stderr).toContain("live/part-b-fail");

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
      const rejectedNoCfg = runNode(["scripts/run-scenarios.ts", "--scenarios-dir", noCfgDir]);
      expect(rejectedNoCfg.exitCode).not.toBe(0);
      expect(rejectedNoCfg.stderr).toContain("ADR 0033");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
