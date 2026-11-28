import { describe, expect, it } from "vitest";
import * as scenarios from "../index.ts";
import {
  STORY_INVENTORY,
  buildGeneratedReleaseScenario,
  checkGateHappyPath,
  checkGateReleaseSpec,
  checkStoryCoverage,
  configScenarioPack,
  nonNegativeInt,
  parseRunReport,
  parseScenarioStoryHeader,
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

  it("enforces StoryId membership and ADR 0033 config-origin on story headers while allowing config-free engine fixtures", () => {
    expect(parseScenarioStoryHeader({ id: "t3/engine-fixture" })).toEqual({
      id: "t3/engine-fixture",
    });
    expect(
      parseScenarioStoryHeader({ id: "t3/a", stories: ["story-1"], config: { team: "demo" } }),
    ).toEqual({
      id: "t3/a",
      stories: ["story-1"],
      config: { team: "demo" },
    });
    expect(
      parseScenarioStoryHeader({ id: "t3/b", stories: ["story-2"], config: "./team.json" }),
    ).toEqual({
      id: "t3/b",
      stories: ["story-2"],
      config: "./team.json",
    });
    expect(parseScenarioStoryHeader({ id: "t3/compiled-story", stories: ["story-1"] })).toEqual({
      id: "t3/compiled-story",
      stories: ["story-1"],
    });
    expect(() =>
      parseScenarioStoryHeader({ id: "t3/no-cfg", stories: ["story-1"] }, { requireConfig: true }),
    ).toThrow(/ADR 0033/);
    for (const bad of [
      { id: "t3/empty-cfg", stories: ["story-1"], config: "" },
      { id: "t3/bad", stories: ["story-999"], config: { team: "demo" } },
      { id: "t3/bad", stories: ["story-0"], config: { team: "demo" } },
    ]) {
      expect(() => parseScenarioStoryHeader(bad)).toThrow();
    }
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

describe("template, generator, and configScenarioPack invariants", () => {
  it("rejects empty checkGateHappyPath checks (F6), invalid generator variants (F7), and removes dead wrappers (C4)", () => {
    expect(configScenarioPack({})).toEqual([]);
    expect("boundedLoopSpec" in scenarios).toBe(false);

    expect(() =>
      checkGateHappyPath({
        id: scenarioId("t3/empty-checks"),
        title: "empty",
        spec: checkGateReleaseSpec(),
        protocol: "release",
        openData: { version: "1.0.0" },
        startState: "boarded",
        // @ts-expect-error checkGateHappyPath requires a non-empty check list
        checks: [],
      }),
    ).toThrow(/at least one check/);

    const happy = checkGateHappyPath({
      id: scenarioId("t3/happy"),
      title: "happy",
      spec: checkGateReleaseSpec(),
      protocol: "release",
      openData: { version: "1.0.0" },
      startState: "boarded",
      checks: [
        {
          check: "release.ci-green",
          args: { version: "1.0.0" },
          nextState: "verified",
          advanceMs: nonNegativeInt(5000),
        },
        { check: "release.health-ok", args: { version: "1.0.0" }, nextState: "released" },
      ],
    });
    expect(happy.steps.at(-1)?.expect).toMatchObject({
      states: { $c1: "released" },
      phases: { $c1: "closed" },
    });

    for (const badVariant of [
      { suffix: "edge", version: "1", ignoredVersion: "1", advanceMs: 0, cancelSecond: false },
      { suffix: "edge", version: "", ignoredVersion: "2", advanceMs: 0, cancelSecond: false },
      { suffix: "edge", version: "1", ignoredVersion: "2", advanceMs: -1, cancelSecond: false },
    ]) {
      expect(() => buildGeneratedReleaseScenario(badVariant)).toThrow();
    }
    const validGen = buildGeneratedReleaseScenario({
      suffix: "edge",
      version: "1.0.0",
      ignoredVersion: "2.0.0",
      advanceMs: 0,
      cancelSecond: false,
    });
    expect(validGen.format).toBe("telar.scenario/1");
  });
});
