import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { defineQuery } from "../modules/queries/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  ScenarioConfigError,
  invokeTelar,
  parseRunReport,
  scenarioId,
  storyId,
  telarRunArgs,
  type ScenarioConfigErrorCode,
  type ScenarioQueryProof,
} from "../modules/scenarios/index.ts";
import { runScenarioSuite } from "../scripts/run-suite.ts";
import { REPO_ROOT, passingStoryFixture, writeSuiteFixture } from "./suite-fixtures.ts";

const isRun = (c: readonly string[]): boolean => c[0] === "scenario" && c[1] === "run";
const isCheck = (c: readonly string[]): boolean => c[0] === "check";
const isReplay = (c: readonly string[]): boolean => c[0] === "scenario" && c[1] === "replay";

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("runs each scenario with a fresh --trail via scenario run alone (F34) and fails on broken scenarios or replay mismatches", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-suite-"));
    try {
      const scenariosDir = writeSuiteFixture(path.join(dir, "scenarios"));
      const calls: (readonly string[])[] = [];
      const outputs: string[] = [];
      const res = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        invoke: (bin, args, opts) => {
          calls.push(args);
          const out = invokeTelar(bin, args, opts);
          outputs.push(out.stdout);
          return out;
        },
      });
      const runCalls = calls.filter(isRun);
      const trails = runCalls.map((c) => c[c.indexOf("--trail") + 1]);
      expect(runCalls.length).toBe(2);
      expect(new Set(trails).size).toBe(runCalls.length);
      expect(calls.filter(isCheck)).toEqual([]);
      expect(calls.filter(isReplay)).toEqual([]);
      expect(runCalls[1]?.includes("--plugin") && runCalls[1].includes("guild")).toBe(true);
      expect(res.ok).toBe(true);
      expect(outputs.every((stdout) => stdout.includes("replay ok"))).toBe(true);

      const brokenDir = path.join(dir, "broken");
      mkdirSync(path.join(brokenDir, "core"), { recursive: true });
      writeFileSync(
        path.join(brokenDir, "core", "01-broken.scenario.json"),
        JSON.stringify({
          ...passingStoryFixture("fixture/broken", [storyId("story-1")]),
          steps: [{ input: { kind: "open", protocol: "no-such-protocol", data: {}, as: "c1" } }],
        }),
      );
      const brokenCalls: (readonly string[])[] = [];
      const brokenRes = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir: brokenDir,
        invoke: (bin, args, opts) => {
          brokenCalls.push(args);
          return invokeTelar(bin, args, opts);
        },
      });
      expect(brokenCalls.filter(isCheck)).toEqual([]);
      expect(brokenCalls.filter(isReplay)).toEqual([]);
      expect(brokenRes.ok).toBe(false);
      expect(brokenRes.report.runs[0]?.status).toBe("failed");
      expect(brokenRes.coverage.covered).not.toContain(storyId("story-1"));

      const mismatchRes = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        invoke: (bin, args, opts) => {
          if (args.at(-1)?.endsWith("01-pass.scenario.json")) {
            return { exitCode: 1, stdout: "", stderr: "FAILED: replay mismatch" };
          }
          return invokeTelar(bin, args, opts);
        },
      });
      expect(mismatchRes.ok).toBe(false);
      expect(mismatchRes.report.runs.map((r) => r.status)).toEqual(["failed", "passed"]);
      expect(mismatchRes.coverage.covered).not.toContain(storyId("story-1"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("runs the generated tracer scenarios plus the committed core and config scenarios by default", async () => {
    const calls: (readonly string[])[] = [];
    let sawGuildSpecJcs = false;
    const generated = `${path.sep}.telar${path.sep}run-`;
    const res = await runScenarioSuite({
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
    const builtPacks = GENERATED_SCENARIO_PACKS.map((p) => ({
      partition: p.partition,
      items: p.build(),
    }));
    const expectedGenerated = builtPacks.reduce((sum, pack) => sum + pack.items.length, 0);
    expect(sawGuildSpecJcs).toBe(false);
    expect(runCalls.filter((c) => c.some((arg) => arg.includes(generated))).length).toBe(
      expectedGenerated,
    );
    expect(
      runCalls.some((c) =>
        c.at(-1)?.endsWith("scenarios/core/t3-check-gated-release.scenario.json"),
      ),
    ).toBe(true);
    const pluginRuns = runCalls.filter((c) => c.includes("--plugin"));
    expect(pluginRuns.length).toBe(6 + expectedGenerated);
    const engineCoreRun = runCalls.find((c) =>
      c.at(-1)?.endsWith("scenarios/core/t3-check-gated-release.scenario.json"),
    );
    expect(engineCoreRun?.includes("--plugin")).toBe(false);
    const ack55Run = pluginRuns.find((c) =>
      c.at(-1)?.endsWith("55-story-44-ack-measures.scenario.json"),
    );
    expect(ack55Run?.includes("--plugin")).toBe(true);
    expect(ack55Run?.includes("--config")).toBe(false);
    const story39Run = pluginRuns.find((c) =>
      c.at(-1)?.endsWith("14-story-39-send-hook-withholds.scenario.json"),
    );
    expect(story39Run?.includes("--config")).toBe(true);
    const invalidCfgRun = pluginRuns.find((c) =>
      c.at(-1)?.endsWith("05-invalid-multi-error.scenario.json"),
    );
    expect(invalidCfgRun?.includes("--config")).toBe(false);
    expect(res.coverage.covered.length).toBeGreaterThanOrEqual(32);
    expect(res.coverage.summary).toBe(`Story coverage: ${res.coverage.covered.length}/64`);
    expect(res.coverage.covered).not.toContain(storyId("story-35"));
    expect(res.coverage.covered).not.toContain(storyId("story-14"));
    expect(
      res.report.runs.find((r) => r.id === scenarioId("guild/story-14-blind-readings")),
    ).toEqual({
      status: "failed",
      id: scenarioId("guild/story-14-blind-readings"),
      partition: "core",
      exitCode: 1,
      queryProof: "story-14-refusals-no-facts",
    });
    for (const s of [
      "story-12",
      "story-13",
      "story-15",
      "story-16",
      "story-17",
      "story-18",
      "story-19",
      "story-21",
      "story-22",
      "story-23",
    ]) {
      expect(res.coverage.covered).toContain(storyId(s));
    }
    expect(res.coverage.covered).toContain(storyId("story-8"));
    expect(res.coverage.covered).toContain(storyId("story-9"));
    expect(res.coverage.covered).toContain(storyId("story-39"));
    expect(res.coverage.covered).toContain(storyId("story-40"));
    expect(res.coverage.covered).toContain(storyId("story-41"));
    expect(res.coverage.covered).toContain(storyId("story-42"));
  }, 30_000);

  it("refuses a committed core scenario whose id duplicates a generated scenario even under another filename", async () => {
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
      await expect(runScenarioSuite({ repoRoot: dir })).rejects.toThrow(
        /guild\/story-1-conversation-context/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("runs live queryProofs on the scenario trail, credits on pass, fails and withholds credit on error or thenable, and rejects orphan proof ids", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-qproof-"));
    try {
      const scenariosDir = path.join(dir, "scenarios");
      mkdirSync(path.join(scenariosDir, "core"), { recursive: true });
      writeFileSync(
        path.join(scenariosDir, "core", "01-qproof.scenario.json"),
        JSON.stringify(
          passingStoryFixture("fixture/qproof", [storyId("story-35"), storyId("story-44")]),
        ),
      );

      const countOpened = defineQuery({
        name: "count-opened",
        version: 1,
        row: Schema.Struct({ n: Schema.Int }),
        sql: "SELECT COUNT(*) AS n FROM facts WHERE kind = 'case-opened'",
      });
      const brokenDecode = defineQuery({
        name: "broken-decode",
        version: 1,
        row: Schema.Struct({ kind: Schema.Int }),
        sql: "SELECT kind FROM facts LIMIT 1",
      });

      const unrelatedRes = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        requireMilestone: "B",
        queryProofs: new Map([
          [
            scenarioId("fixture/qproof"),
            [
              {
                name: "unrelated-proof",
                assert: () => undefined,
              },
            ],
          ],
        ]),
      });
      expect(unrelatedRes.ok).toBe(false);
      expect(unrelatedRes.coverage.covered).not.toContain(storyId("story-35"));
      expect(unrelatedRes.coverage.covered).not.toContain(storyId("story-44"));
      expect(unrelatedRes.coverage.missingForMilestone).toContain(storyId("story-35"));
      expect(unrelatedRes.coverage.missingForMilestone).toContain(storyId("story-44"));
      expect(unrelatedRes.report.runs[0]).toMatchObject({
        status: "passed",
        queryProofs: ["unrelated-proof"],
      });

      const passRes = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        queryProofs: new Map([
          [
            scenarioId("fixture/qproof"),
            [
              {
                name: "judgment-accuracy",
                assert: (trail) => {
                  const rows = countOpened.run(trail);
                  expect(rows[0]?.n).toBe(1);
                },
              },
            ],
          ],
        ]),
      });
      expect(passRes.ok).toBe(true);
      expect(passRes.coverage.covered).toContain(storyId("story-35"));
      expect(passRes.coverage.covered).not.toContain(storyId("story-44"));
      expect(passRes.report.runs[0]).toMatchObject({
        status: "passed",
        queryProofs: ["judgment-accuracy"],
      });

      const failRes = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        queryProofs: new Map([
          [
            scenarioId("fixture/qproof"),
            [
              {
                name: "bad-decode-proof",
                assert: (trail) => {
                  brokenDecode.run(trail);
                },
              },
            ],
          ],
        ]),
      });
      expect(failRes.ok).toBe(false);
      expect(failRes.coverage.covered).not.toContain(storyId("story-35"));
      expect(failRes.report.runs[0]).toMatchObject({
        status: "failed",
        queryProof: "bad-decode-proof",
      });

      const reportPath = path.join(dir, "report.json");
      let rejectPending: ((reason?: unknown) => void) | undefined;
      const pending = new Promise<void>((_, fail) => {
        rejectPending = fail;
      });
      const observed = pending.catch((err: unknown) =>
        err instanceof Error ? err.message : String(err),
      );
      const asyncProof: ScenarioQueryProof = {
        name: "async-failing-proof",
        // @ts-expect-error Promise-returning query proof must be rejected at compile time
        assert: () => pending,
      };
      const asyncRes = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        writeReportPath: reportPath,
        queryProofs: new Map([[scenarioId("fixture/qproof"), [asyncProof]]]),
      });
      expect(asyncRes.ok).toBe(false);
      expect(asyncRes.coverage.covered).not.toContain(storyId("story-35"));
      expect(asyncRes.report.runs[0]).toMatchObject({
        status: "failed",
        queryProof: "async-failing-proof",
      });
      const writtenReport = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
      expect(writtenReport.runs[0]).toMatchObject({
        status: "failed",
        queryProof: "async-failing-proof",
      });
      expect(writtenReport.runs[0]).not.toHaveProperty("stories");
      expect(writtenReport.runs[0]).not.toHaveProperty("queryProofs");
      rejectPending?.(new Error("proof failed after return"));
      await expect(observed).resolves.toBe("proof failed after return");

      await expect(
        runScenarioSuite({
          repoRoot: REPO_ROOT,
          scenariosDir,
          queryProofs: new Map([
            [scenarioId("fixture/does-not-exist"), [{ name: "orphan", assert: () => {} }]],
          ]),
        }),
      ).rejects.toThrow(/fixture\/does-not-exist/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("resolves file-backed Story 39 config live with withhold and replay, and fails with ScenarioConfigError on unreadable or rejected config", async () => {
    const story39 = GENERATED_SCENARIO_PACKS.flatMap((pack) => pack.build()).find(
      (item) => item.scenario.id === "guild/story-39-send-hook-withholds",
    )?.scenario;
    expect(story39).toBeDefined();
    if (story39 === undefined) return;

    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-file-cfg-"));
    try {
      const scenariosDir = path.join(dir, "scenarios");
      const coreDir = path.join(scenariosDir, "core");
      const configDir = path.join(scenariosDir, "config");
      mkdirSync(coreDir, { recursive: true });
      mkdirSync(configDir, { recursive: true });
      writeFileSync(
        path.join(coreDir, "01-compiled.scenario.json"),
        JSON.stringify(passingStoryFixture("fixture/compiled-no-cfg", [storyId("story-1")])),
      );
      writeFileSync(path.join(configDir, "spec.json"), JSON.stringify(story39.spec));
      writeFileSync(path.join(configDir, "team-config.json"), JSON.stringify(story39.config));
      const fileBackedPath = path.join(configDir, "14-file-backed-story-39.scenario.json");
      writeFileSync(
        fileBackedPath,
        JSON.stringify({ ...story39, spec: "./spec.json", config: "team-config.json" }),
      );

      const calls: (readonly string[])[] = [];
      const res = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        invoke: (bin, args, opts) => {
          calls.push(args);
          return invokeTelar(bin, args, opts);
        },
      });
      expect(res.ok).toBe(true);
      expect(res.report.runs).toEqual([
        {
          status: "passed",
          id: scenarioId("fixture/compiled-no-cfg"),
          partition: "core",
          stories: [storyId("story-1")],
        },
        {
          status: "passed",
          id: scenarioId("guild/story-39-send-hook-withholds"),
          partition: "config",
          stories: [storyId("story-39")],
        },
      ]);
      const runCalls = calls.filter(isRun);
      expect(runCalls[0]?.includes("--plugin")).toBe(true);
      expect(runCalls[0]?.includes("--config")).toBe(false);
      expect(runCalls[1]?.includes("--plugin")).toBe(true);
      expect(runCalls[1]?.includes("--config")).toBe(true);
      expect(calls.filter(isCheck)).toEqual([]);
      expect(calls.filter(isReplay)).toEqual([]);

      const expectConfigError = async (
        configValue: unknown,
        expectedCode: ScenarioConfigErrorCode,
      ): Promise<void> => {
        writeFileSync(
          fileBackedPath,
          JSON.stringify({ ...story39, spec: "./spec.json", config: configValue }),
        );
        const configCalls: (readonly string[])[] = [];
        try {
          await runScenarioSuite({
            repoRoot: REPO_ROOT,
            scenariosDir,
            invoke: (_bin, args) => {
              if (args.some((arg) => arg.includes("14-file-backed-story-39"))) {
                configCalls.push(args);
              }
              return { exitCode: 0, stdout: "", stderr: "" };
            },
          });
          expect.unreachable(`Expected ScenarioConfigError(${expectedCode})`);
        } catch (err: unknown) {
          expect(err).toBeInstanceOf(ScenarioConfigError);
          if (err instanceof ScenarioConfigError) {
            expect(err.code).toBe(expectedCode);
            expect(err.scenarioId).toBe("guild/story-39-send-hook-withholds");
          }
          expect(configCalls).toEqual([]);
        }
      };

      writeFileSync(path.join(configDir, "broken-json.json"), "{not-json");
      writeFileSync(
        path.join(configDir, "rejected-config.json"),
        JSON.stringify({ format: "bad" }),
      );
      writeFileSync(path.join(dir, "outside.json"), JSON.stringify(story39.config));

      await expectConfigError("missing-config.json", "UNREADABLE_CONFIG");
      await expectConfigError("broken-json.json", "UNREADABLE_CONFIG");
      await expectConfigError("../../outside.json", "UNREADABLE_CONFIG");
      await expectConfigError("rejected-config.json", "REJECTED_CONFIG");
      await expectConfigError({ format: "bad" }, "REJECTED_CONFIG");

      const inlineArgs = telarRunArgs(story39, dir, { configFileName: "inline.config.json" });
      const fileArgs = telarRunArgs(
        { ...story39, spec: "./spec.json", config: "team-config.json" },
        dir,
        { baseDir: configDir, configFileName: "file.config.json" },
      );
      expect(inlineArgs.configPath).toBe(path.join(dir, "inline.config.json"));
      expect(fileArgs.configPath).toBe(path.join(dir, "file.config.json"));
      expect(inlineArgs.runArgs.at(-1)).toBe("--");
      expect(fileArgs.runArgs.at(-1)).toBe("--");
      expect(inlineArgs.pluginArgs.at(-1)).toBe(inlineArgs.configPath);
      expect(fileArgs.pluginArgs.at(-1)).toBe(fileArgs.configPath);
      expect(
        telarRunArgs(
          JSON.parse(
            readFileSync(
              path.join(REPO_ROOT, "scenarios", "core", "t3-check-gated-release.scenario.json"),
              "utf8",
            ),
          ),
          dir,
        ),
      ).toEqual({ runArgs: [], pluginArgs: [] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("runs per-scenario invocations concurrently while preserving deterministic report order", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-par-"));
    try {
      const scenariosDir = path.join(dir, "scenarios");
      const coreDir = path.join(scenariosDir, "core");
      mkdirSync(coreDir, { recursive: true });
      for (const n of ["01", "02", "03"]) {
        writeFileSync(
          path.join(coreDir, `${n}-par.scenario.json`),
          JSON.stringify(passingStoryFixture(`fixture/par-${n}`, [storyId("story-1")])),
        );
      }
      let active = 0;
      let peak = 0;
      const res = await runScenarioSuite({
        repoRoot: REPO_ROOT,
        scenariosDir,
        concurrency: 3,
        invoke: async (_bin, args) => {
          if (isRun(args)) {
            active += 1;
            peak = Math.max(peak, active);
            await new Promise((r) => setTimeout(r, 25));
            active -= 1;
          }
          return { exitCode: 0, stdout: "", stderr: "" };
        },
      });
      expect(res.ok).toBe(true);
      expect(peak).toBeGreaterThanOrEqual(2);
      expect(res.report.runs.map((r) => r.id)).toEqual([
        scenarioId("fixture/par-01"),
        scenarioId("fixture/par-02"),
        scenarioId("fixture/par-03"),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
