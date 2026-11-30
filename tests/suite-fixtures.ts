import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testConfig } from "../modules/config/index.ts";
import {
  buildConfigScenarios,
  scenarioId,
  storyId,
  storyScenario,
  type StoryId,
  type TelarScenarioV1,
} from "../modules/scenarios/index.ts";

export const REPO_ROOT: string = path.resolve(import.meta.dirname, "..");

export function runNode(args: readonly string[]): {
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

export function passingStoryFixture(
  id: string,
  stories: readonly [StoryId, ...StoryId[]],
): TelarScenarioV1 {
  return storyScenario({
    id: scenarioId(id),
    title: `live passing proof ${id}`,
    stories,
    origin: { kind: "compiled-from-config", config: testConfig() },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$c1",
      {
        protocol: "conversation",
        data: {
          kind: "subject",
          title: `Check ${id}`,
          doneWhen: "Done",
          area: "core",
          notes: [],
        },
      },
      { expect: { states: { $c1: "talking" }, phases: { $c1: "open" } } },
    )
    .build();
}

export function writeSuiteFixture(dir: string): string {
  mkdirSync(path.join(dir, "core"), { recursive: true });
  mkdirSync(path.join(dir, "config"), { recursive: true });
  writeFileSync(
    path.join(dir, "core", "01-pass.scenario.json"),
    JSON.stringify(passingStoryFixture("fixture/core", [storyId("story-1")])),
  );
  const areaGrouping = buildConfigScenarios().find(
    (item) => item.scenario.id === "config/area-grouping",
  );
  if (areaGrouping === undefined) throw new Error("missing config/area-grouping scenario");
  writeFileSync(
    path.join(dir, "config", areaGrouping.fileName),
    JSON.stringify(areaGrouping.scenario),
  );
  return dir;
}
