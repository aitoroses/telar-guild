import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { admitGuildConfig, type AdmittedGuildConfig } from "../../config/index.ts";
import { withTrail, type SyncTrailResult, type TrailDb } from "../../queries/index.ts";
import { invokeTelar, resolvePinnedTelarBin, type PinnedTelarBin } from "./telar-bin.ts";
import type { ScenarioV1 } from "./types.ts";

function guildPluginArgs(configPath?: string): readonly string[] {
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

function resolveRelativeWithin(baseDir: string, relPath: string): string | undefined {
  if (relPath.length === 0 || relPath.includes("\0") || path.isAbsolute(relPath)) {
    return undefined;
  }
  const absBase = path.resolve(baseDir);
  const absTarget = path.resolve(absBase, relPath);
  const rel = path.relative(absBase, absTarget);
  if (rel.length === 0 || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return undefined;
  }
  return absTarget;
}

export function specDeclaresGuildSendHook(spec: unknown, baseDir?: string): boolean {
  let target: unknown = spec;
  if (typeof spec === "string") {
    if (baseDir === undefined) return false;
    const specPath = resolveRelativeWithin(baseDir, spec);
    if (specPath === undefined) return false;
    try {
      target = JSON.parse(readFileSync(specPath, "utf8"));
    } catch {
      return false;
    }
  }
  if (!Predicate.isObject(target) || Array.isArray(target)) return false;
  const hooks: unknown = Reflect.get(target, "hooks");
  if (!Predicate.isObject(hooks) || Array.isArray(hooks)) return false;
  return Reflect.get(hooks, "send") === "guild.send";
}

export type ScenarioConfigErrorCode = "UNREADABLE_CONFIG" | "REJECTED_CONFIG";

export class ScenarioConfigError extends Error {
  override readonly name: string = "ScenarioConfigError";
  readonly code: ScenarioConfigErrorCode;
  readonly scenarioId: string;
  constructor(code: ScenarioConfigErrorCode, scenarioId: string, message: string) {
    super(message);
    this.code = code;
    this.scenarioId = scenarioId;
  }
}

export function resolveScenarioGuildConfig(
  scenarioId: string,
  rawConfig: unknown,
  baseDir?: string,
): AdmittedGuildConfig | undefined {
  if (rawConfig === undefined) return undefined;
  const unreadable = (detail: string): ScenarioConfigError =>
    new ScenarioConfigError("UNREADABLE_CONFIG", scenarioId, `Scenario ${scenarioId} ${detail}`);
  let candidate: unknown = rawConfig;
  let sourceDesc = "inline config";
  if (typeof rawConfig === "string") {
    sourceDesc = `config "${rawConfig}"`;
    if (baseDir === undefined) {
      throw unreadable(`declares relative ${sourceDesc} without a base directory`);
    }
    const cfgPath = resolveRelativeWithin(baseDir, rawConfig);
    if (cfgPath === undefined) throw unreadable(`has invalid relative ${sourceDesc}`);
    try {
      candidate = JSON.parse(readFileSync(cfgPath, "utf8"));
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      throw unreadable(`could not load ${sourceDesc}: ${msg}`);
    }
    if (!Predicate.isObject(candidate) || Array.isArray(candidate)) {
      throw unreadable(`${sourceDesc} must contain a JSON object`);
    }
  } else if (!Predicate.isObject(candidate) || Array.isArray(candidate)) {
    throw unreadable("config must be a relative path or JSON object");
  }
  const admitted = admitGuildConfig(candidate);
  if (Result.isFailure(admitted)) {
    const reasons = admitted.failure
      .map((e) => `${e.path.join(".") || "<root>"}: ${e.reason}`)
      .join("; ");
    throw new ScenarioConfigError(
      "REJECTED_CONFIG",
      scenarioId,
      `Scenario ${scenarioId} ${sourceDesc} failed admitGuildConfig: ${reasons}`,
    );
  }
  return admitted.success;
}

export interface TelarRunArgsOptions {
  readonly baseDir?: string;
  readonly forcePlugin?: boolean;
  readonly configFileName?: string;
}

export interface TelarRunArgs {
  readonly runArgs: readonly string[];
  readonly pluginArgs: readonly string[];
  readonly configPath?: string;
}

export function telarRunArgs(
  scenario: unknown,
  workDir: string,
  options?: TelarRunArgsOptions,
): TelarRunArgs {
  const isObj = Predicate.isObject(scenario) && !Array.isArray(scenario);
  const spec: unknown = isObj ? Reflect.get(scenario, "spec") : undefined;
  const rawConfig: unknown = isObj ? Reflect.get(scenario, "config") : undefined;
  const rawId: unknown = isObj ? Reflect.get(scenario, "id") : undefined;
  const id = typeof rawId === "string" && rawId.length > 0 ? rawId : "<unknown>";
  const declaresSendHook = specDeclaresGuildSendHook(spec, options?.baseDir);
  if (!declaresSendHook && options?.forcePlugin !== true) {
    return { runArgs: [], pluginArgs: [] };
  }
  const admitted = declaresSendHook
    ? resolveScenarioGuildConfig(id, rawConfig, options?.baseDir)
    : undefined;
  let configPath: string | undefined;
  if (admitted !== undefined) {
    configPath = path.join(workDir, options?.configFileName ?? "config.json");
    writeFileSync(configPath, `${JSON.stringify(admitted.raw)}\n`);
  }
  const pluginArgs = guildPluginArgs(configPath);
  return {
    runArgs: [...pluginArgs, "--"],
    pluginArgs,
    ...(configPath !== undefined ? { configPath } : {}),
  };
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
    const pluginArgs = options?.pluginArgs ?? telarRunArgs(scenario, workDir).runArgs;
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
