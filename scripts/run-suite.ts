import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { admitGuildConfig } from "../modules/config/index.ts";
import { withTrail } from "../modules/queries/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  checkStoryCoverage,
  invokeTelar,
  parseScenarioStoryHeader,
  resolvePinnedTelarBin,
  type Milestone,
  type Partition,
  type PinnedTelarBin,
  type RunReport,
  type ScenarioId,
  type ScenarioQueryProof,
  type ScenarioRunRecord,
  type StoryCoverageResult,
} from "../modules/scenarios/index.ts";

function listSortedScenarios(dir: string): readonly string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith(".scenario.json"))
        .toSorted()
        .map((name) => path.join(dir, name))
    : [];
}

function materializeGeneratedScenarios(runDir: string): {
  readonly coreFiles: readonly string[];
  readonly configFiles: readonly string[];
  readonly ids: ReadonlyMap<string, string>;
  readonly queryProofs: ReadonlyMap<ScenarioId, readonly ScenarioQueryProof[]>;
} {
  const coreDir = path.join(runDir, "core");
  const configDir = path.join(runDir, "config");
  mkdirSync(coreDir, { recursive: true });
  mkdirSync(configDir, { recursive: true });
  const ids = new Map<string, string>();
  const queryProofs = new Map<ScenarioId, readonly ScenarioQueryProof[]>();
  const fileNames = new Set<string>();
  const coreFiles: string[] = [];
  const configFiles: string[] = [];
  for (const pack of GENERATED_SCENARIO_PACKS) {
    for (const item of pack.build()) {
      const partition = item.partition ?? "core";
      const fileKey = `${partition}/${item.fileName}`;
      if (fileNames.has(fileKey)) {
        throw new Error(
          `Generated scenario pack ${pack.name} duplicates fileName ${item.fileName}`,
        );
      }
      if (ids.has(item.scenario.id)) {
        throw new Error(
          `Generated scenario pack ${pack.name} duplicates scenario id ${item.scenario.id}`,
        );
      }
      const outPath = path.join(partition === "config" ? configDir : coreDir, item.fileName);
      writeFileSync(outPath, `${JSON.stringify(item.scenario)}\n`);
      fileNames.add(fileKey);
      ids.set(item.scenario.id, item.fileName);
      if (item.queryProofs !== undefined) {
        queryProofs.set(item.scenario.id, item.queryProofs);
      }
      if (partition === "config") configFiles.push(outPath);
      else coreFiles.push(outPath);
    }
  }
  return { coreFiles, configFiles, ids, queryProofs };
}

function runQueryProofsOnTrail(
  trailPath: string,
  proofs: readonly ScenarioQueryProof[],
):
  | { readonly ok: true; readonly names: readonly string[] }
  | { readonly ok: false; readonly failedProof: string; readonly error: unknown } {
  for (const proof of proofs) {
    if (proof.name.trim().length === 0) {
      throw new Error("ScenarioQueryProof.name must be non-empty");
    }
  }
  let currentName = proofs[0]?.name ?? "query-proof";
  try {
    withTrail(trailPath, (trail) => {
      for (const proof of proofs) {
        currentName = proof.name;
        const returned: unknown = proof.assert(trail);
        if (Predicate.isPromiseLike(returned)) {
          throw new Error(
            `Query proof ${proof.name} must be synchronous and must not return a thenable`,
          );
        }
      }
    });
    return { ok: true, names: proofs.map((p) => p.name) };
  } catch (error: unknown) {
    return { ok: false, failedProof: currentName, error };
  }
}

function runPartition(
  bin: PinnedTelarBin,
  partition: Partition,
  files: readonly string[],
  pluginArgs: readonly string[],
  repoRoot: string,
  exec: typeof invokeTelar,
  queryProofs: ReadonlyMap<ScenarioId, readonly ScenarioQueryProof[]>,
  seenScenarioIds: Set<ScenarioId>,
): { readonly ok: boolean; readonly records: readonly ScenarioRunRecord[] } {
  const headers = files.map((file) => {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    const rawConfig =
      Predicate.isObject(parsed) && !Array.isArray(parsed) ? parsed["config"] : undefined;
    const admittedConfig =
      partition === "config" &&
      rawConfig !== undefined &&
      Result.isSuccess(admitGuildConfig(rawConfig))
        ? rawConfig
        : undefined;
    return {
      file,
      admittedConfig,
      header: parseScenarioStoryHeader(parsed, { requireConfig: partition === "config" }),
    };
  });
  const checked = exec(bin, ["check", "scenario", ...files], { cwd: repoRoot });
  if (checked.exitCode !== 0) process.stderr.write(checked.stderr);
  const trailDir = mkdtempSync(path.join(tmpdir(), `telar-trail-${partition}-`));
  try {
    const records: ScenarioRunRecord[] = headers.map(({ file, admittedConfig, header }, index) => {
      seenScenarioIds.add(header.id);
      if (checked.exitCode !== 0) {
        const checkOne = exec(bin, ["check", "scenario", file], { cwd: repoRoot });
        if (checkOne.exitCode !== 0) {
          return { status: "failed", id: header.id, partition, exitCode: checkOne.exitCode };
        }
      }
      const trailPath = path.join(trailDir, `${index}.sqlite`);
      let runPluginArgs = pluginArgs;
      if (admittedConfig !== undefined && pluginArgs.length > 0) {
        const cfgPath = path.join(trailDir, `${index}.config.json`);
        writeFileSync(cfgPath, `${JSON.stringify(admittedConfig)}\n`);
        runPluginArgs = [...pluginArgs.slice(0, -1), "--arg", "--config", "--arg", cfgPath, "--"];
      }
      const res = exec(bin, ["scenario", "run", "--trail", trailPath, ...runPluginArgs, file], {
        cwd: repoRoot,
      });
      process.stdout.write(res.stdout);
      process.stderr.write(res.stderr);
      if (res.exitCode !== 0) {
        return res.exitCode === 2
          ? { status: "unsupported", id: header.id, partition, exitCode: 2 }
          : { status: "failed", id: header.id, partition, exitCode: res.exitCode };
      }
      const replay = exec(bin, ["scenario", "replay", trailPath], { cwd: repoRoot });
      process.stdout.write(replay.stdout);
      process.stderr.write(replay.stderr);
      if (replay.exitCode !== 0) {
        return { status: "failed", id: header.id, partition, exitCode: replay.exitCode };
      }
      const proofs = queryProofs.get(header.id);
      if (proofs !== undefined && proofs.length > 0) {
        const proofRes = runQueryProofsOnTrail(trailPath, proofs);
        if (!proofRes.ok) {
          const msg =
            proofRes.error instanceof Error ? proofRes.error.message : String(proofRes.error);
          process.stderr.write(
            `Query proof ${proofRes.failedProof} failed for ${header.id}: ${msg}\n`,
          );
          return {
            status: "failed",
            id: header.id,
            partition,
            exitCode: 1,
            queryProof: proofRes.failedProof,
          };
        }
        return {
          status: "passed",
          id: header.id,
          partition,
          stories: header.stories ?? [],
          queryProofs: proofRes.names,
        };
      }
      return { status: "passed", id: header.id, partition, stories: header.stories ?? [] };
    });
    return { ok: records.every((r) => r.status === "passed"), records };
  } finally {
    rmSync(trailDir, { recursive: true, force: true });
  }
}

export interface SuiteOptions {
  readonly repoRoot?: string;
  readonly scenariosDir?: string;
  readonly requireMilestone?: Milestone;
  readonly writeReportPath?: string;
  readonly invoke?: typeof invokeTelar;
  readonly queryProofs?: ReadonlyMap<ScenarioId, readonly ScenarioQueryProof[]>;
}

export interface SuiteResult {
  readonly ok: boolean;
  readonly report: RunReport;
  readonly coverage: StoryCoverageResult;
}

export function runScenarioSuite(options?: SuiteOptions): SuiteResult {
  const repoRoot = path.resolve(options?.repoRoot ?? process.cwd());
  const scenariosDir = path.resolve(repoRoot, options?.scenariosDir ?? "scenarios");
  const isDefaultDir = options?.scenariosDir === undefined;
  let generatedRunDir: string | undefined;
  try {
    let coreFiles: readonly string[];
    let configFiles: readonly string[];
    const allQueryProofs = new Map<ScenarioId, readonly ScenarioQueryProof[]>();
    if (isDefaultDir) {
      const telarDir = path.join(repoRoot, ".telar");
      mkdirSync(telarDir, { recursive: true });
      generatedRunDir = mkdtempSync(path.join(telarDir, "run-"));
      const materialized = materializeGeneratedScenarios(generatedRunDir);
      for (const [id, proofs] of materialized.queryProofs) {
        allQueryProofs.set(id, proofs);
      }
      const handWrittenCore = listSortedScenarios(path.join(scenariosDir, "core"));
      const handWrittenConfig = listSortedScenarios(path.join(scenariosDir, "config"));
      for (const file of [...handWrittenCore, ...handWrittenConfig]) {
        const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
        const header = parseScenarioStoryHeader(parsed);
        const generatedFile = materialized.ids.get(header.id);
        if (generatedFile !== undefined) {
          throw new Error(
            `Committed scenario ${file} duplicates generated scenario id ${header.id} (${generatedFile}); keep generated scenarios in TypeScript builders only`,
          );
        }
      }
      coreFiles = [...materialized.coreFiles, ...handWrittenCore].toSorted((a, b) =>
        path.basename(a).localeCompare(path.basename(b)),
      );
      configFiles = [...materialized.configFiles, ...handWrittenConfig].toSorted((a, b) =>
        path.basename(a).localeCompare(path.basename(b)),
      );
    } else {
      coreFiles = listSortedScenarios(path.join(scenariosDir, "core"));
      configFiles = listSortedScenarios(path.join(scenariosDir, "config"));
    }
    if (options?.queryProofs !== undefined) {
      for (const [id, proofs] of options.queryProofs) {
        if (allQueryProofs.has(id)) {
          throw new Error(`Duplicate query proofs registered for scenario ${id}`);
        }
        allQueryProofs.set(id, proofs);
      }
    }
    if (coreFiles.length === 0) {
      throw new Error(`${path.join(scenariosDir, "core")} has no *.scenario.json files`);
    }
    const bin = resolvePinnedTelarBin({ repoRoot });
    const exec = options?.invoke ?? invokeTelar;
    const seenScenarioIds = new Set<ScenarioId>();
    const core = runPartition(
      bin,
      "core",
      coreFiles,
      [],
      repoRoot,
      exec,
      allQueryProofs,
      seenScenarioIds,
    );
    const config =
      configFiles.length > 0
        ? runPartition(
            bin,
            "config",
            configFiles,
            [
              "--plugin",
              "guild",
              "--exec",
              "node",
              "--arg",
              "scripts/guild-config-plugin.ts",
              "--",
            ],
            repoRoot,
            exec,
            allQueryProofs,
            seenScenarioIds,
          )
        : { ok: true, records: [] };
    for (const id of allQueryProofs.keys()) {
      if (!seenScenarioIds.has(id)) {
        throw new Error(`Orphaned query proof registered for missing scenario ${id}`);
      }
    }
    const runs = [...core.records, ...config.records];
    const report: RunReport = { format: "telar-guild.run-report/1", runs };
    if (options?.writeReportPath !== undefined) {
      const outPath = path.resolve(repoRoot, options.writeReportPath);
      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
    }
    const coverage = checkStoryCoverage(
      runs,
      options?.requireMilestone !== undefined
        ? { upToMilestone: options.requireMilestone }
        : undefined,
    );
    return { ok: core.ok && config.ok && coverage.ok, report, coverage };
  } finally {
    if (generatedRunDir !== undefined) {
      rmSync(generatedRunDir, { recursive: true, force: true });
    }
  }
}

export function printCoverageSummary(
  coverage: StoryCoverageResult,
  requireMilestone?: Milestone,
): void {
  process.stdout.write(`${coverage.summary}\n`);
  if (coverage.uncovered.length > 0) {
    process.stdout.write(
      `Uncovered stories (${coverage.uncovered.length}): ${coverage.uncovered.join(", ")}\n`,
    );
  }
  if (coverage.nonPassingRuns.length > 0) {
    process.stderr.write(`Non-passing scenarios: ${coverage.nonPassingRuns.join(", ")}\n`);
  }
  if (coverage.missingForMilestone.length > 0) {
    process.stderr.write(
      `Missing stories for milestone ${requireMilestone ?? ""}: ${coverage.missingForMilestone.join(", ")}\n`,
    );
  }
}
