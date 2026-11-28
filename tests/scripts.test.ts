import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testConfig } from "../modules/config/index.ts";
import {
  checkGateReleaseSpec,
  invokeTelar,
  parseRunReport,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
  type ScenarioV1,
  type StoryId,
} from "../modules/scenarios/index.ts";
import { runScenarioSuite } from "../scripts/run-suite.ts";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");

interface NodeResult {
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

async function runNode(args: readonly string[]): Promise<NodeResult> {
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

function passingStoryFixture(id: string, stories: readonly [StoryId, ...StoryId[]]): ScenarioV1 {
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

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  let repoDir = "";
  let reportPath = "";
  let repoRun: NodeResult | undefined;
  let repoCheckStories: NodeResult | undefined;

  beforeAll(async () => {
    repoDir = mkdtempSync(path.join(tmpdir(), "telar-scripts-repo-"));
    reportPath = path.join(repoDir, "run-report.json");
    [repoRun, repoCheckStories] = await Promise.all([
      runNode(["scripts/run-scenarios.ts", "--report", reportPath, "--require-milestone", "A"]),
      runNode(["scripts/check-stories.ts", "--require-milestone", "A"]),
    ]);
  });

  afterAll(() => {
    if (repoDir.length > 0) {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it("runs repo core and config scenarios, writes a valid RunReport, and passes Milestone A at 11/64 coverage", () => {
    expect(repoRun).toBeDefined();
    if (repoRun === undefined) return;
    expect(repoRun.exitCode, repoRun.stderr).toBe(0);
    const report = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
    expect(report.runs.length).toBeGreaterThanOrEqual(16);
    expect(report.runs.every((r) => r.status === "passed")).toBe(true);
    expect(repoRun.stdout.match(/^REPLAY_OK /gm)?.length ?? 0).toBe(report.runs.length);
    expect(repoRun.stdout).toContain("Story coverage: 11/64");
    expect(repoRun.stdout).toContain("Uncovered stories (53):");
  });

  it("passes scripts/check-stories.ts --require-milestone A on the repo suite at 11/64 coverage", () => {
    expect(repoCheckStories).toBeDefined();
    if (repoCheckStories === undefined) return;
    expect(repoCheckStories.exitCode, repoCheckStories.stderr).toBe(0);
    expect(repoCheckStories.stdout).toContain("Story coverage: 11/64");
    expect(repoCheckStories.stdout).toContain("REPLAY_OK ");
  });

  it("runs each scenario with a fresh --trail plus separate replay and refuses to credit replay failures (F1)", () => {
    const calls: (readonly string[])[] = [];
    let sawGuildSpecJcs = false;
    const res = runScenarioSuite({
      repoRoot: REPO_ROOT,
      invoke: (bin, args, opts) => {
        calls.push(args);
        const runArg = args.find((arg) => arg.includes(`${path.sep}.telar${path.sep}run-`));
        if (runArg !== undefined && existsSync(path.join(path.dirname(runArg), "guild.spec.jcs"))) {
          sawGuildSpecJcs = true;
        }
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
    expect(sawGuildSpecJcs).toBe(false);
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

  it("rejects fabricated --report gate input and gates Milestone A from live runs only (F2)", async () => {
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

      const passDir = path.join(dir, "live-pass");
      const passCoreDir = path.join(passDir, "core");
      mkdirSync(passCoreDir, { recursive: true });
      const failDir = path.join(dir, "live-fail");
      const failCoreDir = path.join(failDir, "core");
      mkdirSync(failCoreDir, { recursive: true });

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
      const partAJson = JSON.stringify(passingStoryFixture("live/part-a", firstTen));
      writeFileSync(path.join(passCoreDir, "01-part-a.scenario.json"), partAJson);
      writeFileSync(
        path.join(passCoreDir, "02-part-b.scenario.json"),
        JSON.stringify(passingStoryFixture("live/part-b", [storyId("story-51")])),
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
      writeFileSync(path.join(failCoreDir, "01-part-a.scenario.json"), partAJson);
      writeFileSync(
        path.join(failCoreDir, "02-part-b.scenario.json"),
        JSON.stringify(failingScenario),
      );

      const [rejectedFake, livePass, liveFail] = await Promise.all([
        runNode([
          "scripts/check-stories.ts",
          "--report",
          fabricatedPath,
          "--require-milestone",
          "A",
        ]),
        runNode([
          "scripts/check-stories.ts",
          "--scenarios-dir",
          passDir,
          "--require-milestone",
          "A",
        ]),
        runNode([
          "scripts/check-stories.ts",
          "--scenarios-dir",
          failDir,
          "--require-milestone",
          "A",
        ]),
      ]);

      expect(rejectedFake.exitCode).not.toBe(0);
      expect(livePass.exitCode, livePass.stderr).toBe(0);
      expect(livePass.stdout).toContain("Story coverage: 11/64");
      expect(liveFail.exitCode).toBe(1);
      expect(liveFail.stdout).toContain("Story coverage: 10/64");
      expect(liveFail.stderr).toContain("story-51");
      expect(liveFail.stderr).toContain("live/part-b-fail");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects config-partition story scenarios that omit a configuration (ADR 0033)", async () => {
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
      const rejectedNoCfg = await runNode([
        "scripts/check-stories.ts",
        "--scenarios-dir",
        noCfgDir,
      ]);
      expect(rejectedNoCfg.exitCode).not.toBe(0);
      expect(rejectedNoCfg.stderr).toContain("ADR 0033");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
