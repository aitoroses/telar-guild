import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { admitGuildConfig } from "../../config/index.ts";
import { withTrail, type SyncTrailResult, type TrailDb } from "../../queries/index.ts";
import { invokeTelar, resolvePinnedTelarBin, type PinnedTelarBin } from "./telar-bin.ts";
import type { ScenarioV1 } from "./types.ts";

export function guildPluginArgs(configPath?: string): readonly string[] {
  return [
    "--plugin",
    "guild",
    "--exec",
    process.execPath,
    "--arg",
    "scripts/guild-config-plugin.ts",
    ...(configPath !== undefined ? ["--arg", "--config", "--arg", configPath] : []),
  ];
}

export function specDeclaresGuildSendHook(spec: unknown): boolean {
  if (!Predicate.isObject(spec) || Array.isArray(spec)) return false;
  const hooks: unknown = Reflect.get(spec, "hooks");
  if (!Predicate.isObject(hooks) || Array.isArray(hooks)) return false;
  return Reflect.get(hooks, "send") === "guild.send";
}

export type ScenarioTrailErrorCode = "CHECK_FAILED" | "RUN_FAILED" | "REPLAY_FAILED";

export class ScenarioTrailError extends Error {
  override readonly name: string = "ScenarioTrailError";
  readonly code: ScenarioTrailErrorCode;
  readonly scenarioId: string;
  readonly exitCode: number;
  constructor(code: ScenarioTrailErrorCode, scenarioId: string, exitCode: number, message: string) {
    super(message);
    this.code = code;
    this.scenarioId = scenarioId;
    this.exitCode = exitCode;
  }
}

export interface ScenarioQueryProof {
  readonly name: string;
  readonly assert: (trail: TrailDb) => undefined;
}

export interface RunScenarioWithTrailOptions {
  readonly bin?: PinnedTelarBin;
  readonly repoRoot?: string;
  readonly pluginArgs?: readonly string[];
  readonly invoke?: typeof invokeTelar;
}

export function runScenarioWithTrail<A>(
  scenario: ScenarioV1,
  fn: (trail: TrailDb) => SyncTrailResult<A>,
  options?: RunScenarioWithTrailOptions,
): A {
  const repoRoot = path.resolve(options?.repoRoot ?? process.cwd());
  const bin = options?.bin ?? resolvePinnedTelarBin({ repoRoot });
  const exec = options?.invoke ?? invokeTelar;
  const workDir = mkdtempSync(path.join(tmpdir(), "telar-query-trail-"));
  const scenarioPath = path.join(workDir, "scenario.json");
  const trailPath = path.join(workDir, "trail.sqlite");
  try {
    let pluginArgs = options?.pluginArgs;
    if (pluginArgs === undefined) {
      if (specDeclaresGuildSendHook(scenario.spec)) {
        let cfgPath: string | undefined;
        if (scenario.config !== undefined && Result.isSuccess(admitGuildConfig(scenario.config))) {
          cfgPath = path.join(workDir, "config.json");
          writeFileSync(cfgPath, `${JSON.stringify(scenario.config)}\n`);
        }
        pluginArgs = [...guildPluginArgs(cfgPath), "--"];
      } else {
        pluginArgs = [];
      }
    }
    writeFileSync(scenarioPath, `${JSON.stringify(scenario)}\n`);
    const checked = exec(bin, ["check", "scenario", scenarioPath], { cwd: repoRoot });
    if (checked.exitCode !== 0) {
      throw new ScenarioTrailError(
        "CHECK_FAILED",
        scenario.id,
        checked.exitCode,
        `telar check scenario failed for ${scenario.id} (exit ${checked.exitCode}): ${checked.stderr.trim()}`,
      );
    }
    const run = exec(bin, ["scenario", "run", "--trail", trailPath, ...pluginArgs, scenarioPath], {
      cwd: repoRoot,
    });
    if (run.exitCode !== 0) {
      throw new ScenarioTrailError(
        "RUN_FAILED",
        scenario.id,
        run.exitCode,
        `telar scenario run failed for ${scenario.id} (exit ${run.exitCode}): ${run.stderr.trim() || run.stdout.trim()}`,
      );
    }
    const replay = exec(bin, ["scenario", "replay", trailPath], { cwd: repoRoot });
    if (replay.exitCode !== 0) {
      throw new ScenarioTrailError(
        "REPLAY_FAILED",
        scenario.id,
        replay.exitCode,
        `telar scenario replay failed for ${scenario.id} (exit ${replay.exitCode}): ${replay.stderr.trim() || replay.stdout.trim()}`,
      );
    }
    return withTrail(trailPath, fn);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
