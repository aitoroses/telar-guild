import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { call } from "../../../installation/installation.mjs";
import * as scenarios from "../index.ts";
import { telar } from "./telar.ts";
import {
  STORY_INVENTORY,
  buildGeneratedReleaseScenario,
  checkGatedReleaseScenarioArb,
  checkGateHappyPath,
  checkGateReleaseSpec,
  checkStoryCoverage,
  configScenarioPack,
  parseScenarioStoryHeader,
  refusalPreservesState,
  scenario,
  scenarioId,
  stepById,
  storyId,
  storyScenario,
  type CoveredScenario,
} from "../index.ts";

const decodeTests = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      scenario: Schema.Unknown,
      proofs: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
    }),
  ),
);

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
  it("covers every story up to Milestone B with the installation's tests, the scenarios telar test runs", () => {
    const reply = call({
      type: "call",
      id: "t",
      point: "install:test",
      args: { config: { name: "guild" } },
    });
    if (reply.type !== "answer") throw new Error(reply.message);
    const tests = decodeTests(reply.value);
    const covered: readonly CoveredScenario[] = tests.map(({ scenario: doc, proofs }) => {
      const header = parseScenarioStoryHeader(doc);
      return {
        id: header.id,
        stories: header.stories ?? [],
        queryProofs: (proofs ?? []).map((proof) => proof.name),
      };
    });
    const coverage = checkStoryCoverage(covered, { upToMilestone: "B" });
    expect(coverage.missingForMilestone).toEqual([]);
    expect(coverage.ok).toBe(true);
  });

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

  it("passes Milestone A when all 11 Milestone A stories are covered and fails on a missing one", () => {
    const passing: readonly CoveredScenario[] = [
      {
        id: scenarioId("core/a"),
        stories: MILESTONE_A_IDS.slice(0, 7),
      },
      {
        id: scenarioId("config/a"),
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
          id: scenarioId("core/partial"),
          stories: MILESTONE_A_IDS.slice(0, 10),
        },
      ],
      { upToMilestone: "A" },
    );
    expect(missingOne.ok).toBe(false);
    expect(missingOne.missingForMilestone).toEqual([storyId("story-51")]);
  });

  it("marks Story 10 as Milestone C, Story 39 as Milestone B (Q2), and gates Stories 35 and 44 on their own named queryProofs", () => {
    const s10 = STORY_INVENTORY.find((s) => s.id === storyId("story-10"));
    const s35 = STORY_INVENTORY.find((s) => s.id === storyId("story-35"));
    const s39 = STORY_INVENTORY.find((s) => s.id === storyId("story-39"));
    const s44 = STORY_INVENTORY.find((s) => s.id === storyId("story-44"));
    expect(s10?.milestone).toBe("C");
    expect(s39?.milestone).toBe("B");
    expect(s35?.requiredQueryProofs).toEqual(["judgment-accuracy"]);
    expect(s44?.requiredQueryProofs).toEqual(["ack-measures"]);

    const withoutProof = checkStoryCoverage([
      {
        id: scenarioId("guild/story-35"),
        stories: [storyId("story-35")],
      },
      {
        id: scenarioId("guild/story-44"),
        stories: [storyId("story-44")],
      },
    ]);
    expect(withoutProof.covered).not.toContain(storyId("story-35"));
    expect(withoutProof.covered).not.toContain(storyId("story-44"));

    const substitutedProof = checkStoryCoverage(
      [
        {
          id: scenarioId("guild/story-35"),
          stories: [storyId("story-35")],
          queryProofs: ["ack-measures"],
        },
        {
          id: scenarioId("guild/story-44"),
          stories: [storyId("story-44")],
          queryProofs: ["unrelated-proof"],
        },
      ],
      { upToMilestone: "B" },
    );
    expect(substitutedProof.ok).toBe(false);
    expect(substitutedProof.covered).not.toContain(storyId("story-35"));
    expect(substitutedProof.covered).not.toContain(storyId("story-44"));
    expect(substitutedProof.missingForMilestone).toContain(storyId("story-35"));
    expect(substitutedProof.missingForMilestone).toContain(storyId("story-44"));

    const withProof = checkStoryCoverage([
      {
        id: scenarioId("guild/story-35"),
        stories: [storyId("story-35")],
        queryProofs: ["judgment-accuracy"],
      },
      {
        id: scenarioId("guild/story-44"),
        stories: [storyId("story-44")],
        queryProofs: ["ack-measures"],
      },
    ]);
    expect(withProof.covered).toContain(storyId("story-35"));
    expect(withProof.covered).toContain(storyId("story-44"));
  });
});

describe("template, generator, and configScenarioPack invariants", () => {
  it("rejects empty checkGateHappyPath checks (F6), invalid generator variants (F7), and removes dead wrappers (C4)", () => {
    expect(configScenarioPack(testConfig())).toHaveLength(1);
    expect("boundedLoopSpec" in scenarios).toBe(false);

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
          advanceMs: 5000,
        },
        { check: "release.health-ok", args: { version: "1.0.0" }, nextState: "released" },
      ],
    });
    expect(stepById(happy, "check-release.health-ok-ok").expect).toMatchObject({
      states: { $c1: "released" },
      phases: { $c1: "closed" },
    });

    for (const badVariant of [
      { suffix: "edge", version: "1", ignoredVersion: "1", advanceMs: 0, cancelSecond: false },
      { suffix: "edge", version: "", ignoredVersion: "2", advanceMs: 0, cancelSecond: false },
      { suffix: "edge", version: "1", ignoredVersion: "2", advanceMs: -1, cancelSecond: false },
      { suffix: "edge", version: "$ghost", ignoredVersion: "1", advanceMs: 0, cancelSecond: false },
      { suffix: "edge", version: "1", ignoredVersion: "$ghost", advanceMs: 0, cancelSecond: false },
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

  it("validates every builder, template, and generator output with telar/scenario", () => {
    const baseSpec = checkGateReleaseSpec();
    expect(checkGateReleaseSpec({ maxCycles: 5 }).format).toBe("telar.spec/1");

    const emitted = [
      scenario({ id: scenarioId("t3/conf-builder"), title: "builder", spec: baseSpec })
        .open("$r1", { protocol: "release", data: { version: "1.0.0" } })
        .cancel({ case: "$r1", reason: "done" })
        .build(),
      storyScenario({
        id: scenarioId("t3/conf-story"),
        title: "story",
        stories: [storyId("story-1")],
        origin: { kind: "plugin-config", config: testConfig(), spec: baseSpec },
      })
        .open("$r1", { protocol: "release", data: { version: "1.0.0" } })
        .cancel({ case: "$r1", reason: "done" })
        .build(),
      checkGateHappyPath({
        id: scenarioId("t3/conf-happy"),
        title: "happy",
        spec: baseSpec,
        protocol: "release",
        openData: { version: "1.0.0" },
        startState: "boarded",
        checks: [{ check: "release.ci-green", args: { version: "1.0.0" }, nextState: "verified" }],
      }),
      refusalPreservesState({
        id: scenarioId("t3/conf-refusal"),
        title: "refusal",
        spec: baseSpec,
        protocol: "release",
        invalidData: { version: 1 },
        expectedCode: "INVALID_CASE_DATA",
        validData: { version: "1.0.0" },
        startState: "boarded",
      }),
      checkGateHappyPath({
        id: scenarioId("t3/conf-loop"),
        title: "loop",
        spec: checkGateReleaseSpec({ maxCycles: 3 }),
        protocol: "release",
        openData: { version: "1.0.0" },
        startState: "boarded",
        checks: [
          { check: "release.ci-green", args: { version: "1.0.0" }, nextState: "verified" },
          { check: "release.health-ok", args: { version: "1.0.0" }, nextState: "released" },
        ],
      }),
      buildGeneratedReleaseScenario({
        suffix: "one",
        version: "1.0.0",
        ignoredVersion: "2.0.0",
        advanceMs: 0,
        cancelSecond: true,
      }),
      ...fc.sample(checkGatedReleaseScenarioArb, { seed: 20261128, numRuns: 10 }),
    ];
    const dir = mkdtempSync(path.join(tmpdir(), "telar-stories-check-"));
    try {
      const files = emitted.map((sc, i) => {
        const file = path.join(dir, `emitted-${i}.scenario.json`);
        writeFileSync(file, JSON.stringify(sc));
        return file;
      });
      const checked = telar(["check", "scenario", ...files]);
      expect(checked.exitCode, checked.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
