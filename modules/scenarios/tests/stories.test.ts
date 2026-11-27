import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  STORY_INVENTORY,
  boundedLoop,
  boundedLoopSpec,
  checkGateHappyPath,
  checkGatedReleaseScenarioArb,
  checkStoryCoverage,
  configScenarioPack,
  parseRunReport,
  parseScenarioStoryHeader,
  refusalPreservesState,
  scenarioId,
  storyId,
  type ScenarioRunRecord,
} from "../index.ts";

const MILESTONE_A_IDS = [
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
].map(storyId);

describe("STORY_INVENTORY and story coverage gating", () => {
  it("lists all 64 unique stories and pins Milestone A to Stories 1-7 and 48-51", () => {
    expect(STORY_INVENTORY).toHaveLength(64);
    expect(new Set(STORY_INVENTORY.map((s) => s.id)).size).toBe(64);
    const milestoneA = STORY_INVENTORY.filter((s) => s.milestone === "A").map((s) => s.id);
    expect(milestoneA).toEqual(MILESTONE_A_IDS);
  });

  it("rejects unknown StoryIds in scenario story headers", () => {
    expect(parseScenarioStoryHeader({ id: "t3/a", stories: ["story-1"] })).toEqual({
      id: "t3/a",
      stories: ["story-1"],
    });
    expect(() => parseScenarioStoryHeader({ id: "t3/bad", stories: ["story-999"] })).toThrow();
    expect(() => parseScenarioStoryHeader({ id: "t3/bad", stories: ["story-0"] })).toThrow();
  });

  it("passes Milestone A when all 11 Milestone A stories have passed runs and fails on missing or non-passing runs", () => {
    const passing: readonly ScenarioRunRecord[] = [
      {
        status: "passed",
        id: scenarioId("core/a"),
        partition: "core",
        stories: MILESTONE_A_IDS.slice(0, 7),
      },
      {
        status: "passed",
        id: scenarioId("config/a"),
        partition: "config",
        stories: MILESTONE_A_IDS.slice(7),
      },
    ];
    const ok = checkStoryCoverage(passing, { upToMilestone: "A" });
    expect(ok.ok).toBe(true);
    expect(ok.summary).toBe("Story coverage: 11/64");
    expect(ok.missingForMilestone).toEqual([]);

    const missingOne = checkStoryCoverage(
      [
        {
          status: "passed",
          id: scenarioId("core/partial"),
          partition: "core",
          stories: MILESTONE_A_IDS.slice(0, 10),
        },
      ],
      { upToMilestone: "A" },
    );
    expect(missingOne.ok).toBe(false);
    expect(missingOne.missingForMilestone).toEqual([storyId("story-51")]);

    const withFailure = checkStoryCoverage(
      [
        ...passing,
        { status: "failed", id: scenarioId("core/broken"), partition: "core", exitCode: 1 },
      ],
      { upToMilestone: "A" },
    );
    expect(withFailure.ok).toBe(false);
    expect(withFailure.nonPassingRuns).toEqual([scenarioId("core/broken")]);

    const withUnsupported = checkStoryCoverage([
      ...passing,
      { status: "unsupported", id: scenarioId("core/unsup"), partition: "core", exitCode: 2 },
    ]);
    expect(withUnsupported.ok).toBe(false);
    expect(withUnsupported.nonPassingRuns).toEqual([scenarioId("core/unsup")]);
  });

  it("forbids non-passing ScenarioRunRecord variants from carrying credited stories", () => {
    const failed: ScenarioRunRecord = {
      status: "failed",
      id: scenarioId("core/f"),
      partition: "core",
      exitCode: 1,
      // @ts-expect-error failed runs cannot carry credited stories
      stories: [storyId("story-1")],
    };
    const unsupported: ScenarioRunRecord = {
      status: "unsupported",
      id: scenarioId("core/u"),
      partition: "core",
      exitCode: 2,
      // @ts-expect-error unsupported runs cannot carry credited stories
      stories: [storyId("story-1")],
    };
    expect(failed.status).toBe("failed");
    expect(unsupported.status).toBe("unsupported");
    expect(() =>
      parseRunReport({
        format: "telar-guild.run-report/1",
        runs: [
          { status: "failed", id: "core/f", partition: "core", exitCode: 1, stories: ["story-1"] },
        ],
      }),
    ).toThrow();
  });
});

describe("templates, configScenarioPack stub, and fast-check generator shape", () => {
  it("constructs valid ScenarioV1 objects from templates and seeded fast-check variants", () => {
    const happy = checkGateHappyPath({
      id: scenarioId("t3/happy"),
      title: "happy",
      spec: boundedLoopSpec(5),
      protocol: "release",
      openData: { version: "1.0.0" },
      startState: "boarded",
      checks: [
        {
          check: "release.ci-green",
          args: { version: "1.0.0" },
          nextState: "verified",
          advanceMs: 5000,
        },
        { check: "release.health-ok", args: { version: "1.0.0" }, nextState: "released" },
      ],
      finalState: "released",
    });
    const refusal = refusalPreservesState({
      id: scenarioId("t3/refusal"),
      title: "refusal",
      spec: boundedLoopSpec(5),
      protocol: "release",
      invalidData: { version: 123 },
      expectedCode: "INVALID_CASE_DATA",
      reasonContains: "version",
      validData: { version: "1.0.0" },
      startState: "boarded",
    });
    const loop = boundedLoop({
      id: scenarioId("t3/bounded"),
      title: "bounded",
      maxCycles: 3,
      version: "2.0.0",
    });
    expect(happy.steps.length).toBe(4);
    expect(refusal.steps.length).toBe(3);
    expect(loop.steps.length).toBe(3);
    expect(configScenarioPack({})).toEqual([]);

    const samples = fc.sample(checkGatedReleaseScenarioArb, { seed: 42, numRuns: 10 });
    expect(samples).toHaveLength(10);
    for (const s of samples) {
      expect(s.format).toBe("telar.scenario/1");
      expect(s.steps.length).toBeGreaterThanOrEqual(5);
    }
  });
});
