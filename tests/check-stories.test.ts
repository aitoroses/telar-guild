import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../modules/config/index.ts";
import {
  checkGateReleaseSpec,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
  type StoryId,
} from "../modules/scenarios/index.ts";
import { passingStoryFixture, runNode } from "./suite-fixtures.ts";

const FIRST_TEN_STORIES: readonly [StoryId, ...StoryId[]] = [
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

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("rejects fabricated --report gate input (F2)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-fake-"));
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
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes Milestone A gate when live runs cover all Milestone A stories (F2)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-gate-pass-"));
    try {
      const coreDir = path.join(dir, "core");
      mkdirSync(coreDir, { recursive: true });
      writeFileSync(
        path.join(coreDir, "01-part-a.scenario.json"),
        JSON.stringify(passingStoryFixture("live/part-a", FIRST_TEN_STORIES)),
      );
      writeFileSync(
        path.join(coreDir, "02-part-b.scenario.json"),
        JSON.stringify(passingStoryFixture("live/part-b", [storyId("story-51")])),
      );
      const livePass = runNode([
        "scripts/check-stories.ts",
        "--scenarios-dir",
        dir,
        "--require-milestone",
        "A",
      ]);
      expect(livePass.exitCode, livePass.stderr).toBe(0);
      expect(livePass.stdout).toContain("Story coverage: 11/64");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails Milestone A gate when a live scenario fails to pass (F2)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-gate-fail-"));
    try {
      const coreDir = path.join(dir, "core");
      mkdirSync(coreDir, { recursive: true });
      writeFileSync(
        path.join(coreDir, "01-part-a.scenario.json"),
        JSON.stringify(passingStoryFixture("live/part-a", FIRST_TEN_STORIES)),
      );
      const failingScenario = storyScenario({
        id: scenarioId("live/part-b-fail"),
        title: "failing proof",
        stories: [storyId("story-51")],
        origin: {
          kind: "compiled-from-config",
          config: testConfig(),
        },
      })
        .open("$c1", { protocol: "conversation", data: { title: 123 } }, { result: { ok: true } })
        .build();
      writeFileSync(path.join(coreDir, "02-part-b.scenario.json"), JSON.stringify(failingScenario));
      const liveFail = runNode([
        "scripts/check-stories.ts",
        "--scenarios-dir",
        dir,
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
