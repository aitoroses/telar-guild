import { execFile, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { testConfig } from "../modules/config/index.ts";
import {
  scenarioId,
  storyId,
  storyScenario,
  type ScenarioV1,
  type StoryId,
} from "../modules/scenarios/index.ts";

const execFileAsync = promisify(execFile);

export const REPO_ROOT: string = path.resolve(import.meta.dirname, "..");

export interface NodeResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

interface ExecError {
  readonly code?: number | string;
  readonly stdout?: string;
  readonly stderr?: string;
}

function isExecError(value: unknown): value is ExecError {
  return typeof value === "object" && value !== null;
}

export function runNode(args: readonly string[]): NodeResult {
  const res = spawnSync(process.execPath, [...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error !== undefined) throw res.error;
  return { exitCode: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}

export async function runNodeAsync(args: readonly string[]): Promise<NodeResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [...args], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error: unknown) {
    if (isExecError(error) && typeof error.code === "number") {
      return {
        exitCode: error.code,
        stdout: typeof error.stdout === "string" ? error.stdout : "",
        stderr: typeof error.stderr === "string" ? error.stderr : "",
      };
    }
    throw error;
  }
}

export function passingStoryFixture(
  id: string,
  stories: readonly [StoryId, ...StoryId[]],
): ScenarioV1 {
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
      { states: { $c1: "talking" }, phases: { $c1: "open" } },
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
  for (const name of ["04-area-grouping.scenario.json", "spec.json"]) {
    copyFileSync(path.join(REPO_ROOT, "scenarios", "config", name), path.join(dir, "config", name));
  }
  return dir;
}
