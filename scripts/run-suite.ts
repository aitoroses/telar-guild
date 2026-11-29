import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import { withTrail } from "../modules/queries/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  checkStoryCoverage,
  invokeTelarAsync,
  parseScenarioStoryHeader,
  resolvePinnedTelarBin,
  telarRunArgs,
  type Milestone,
  type Partition,
  type PinnedTelarBin,
  type RunReport,
  type ScenarioId,
  type ScenarioQueryProof,
  type ScenarioRunRecord,
  type StoryCoverageResult,
  type TelarExecResult,
} from "../modules/scenarios/index.ts";

const byName = (a: string, b: string): number => path.basename(a).localeCompare(path.basename(b));

export type TelarInvoker = (
  bin: PinnedTelarBin,
  args: readonly string[],
  options?: { readonly cwd?: string },
) => TelarExecResult | Promise<TelarExecResult>;

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = Array.from<R>({ length: items.length });
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      if (item === undefined) continue;
      out[idx] = await fn(item, idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

function listSortedScenarios(dir: string): readonly string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith(".scenario.json"))
        .toSorted()
        .map((name) => path.join(dir, name))
    : [];
}

function materializeScenarios(runDir: string): {
  readonly files: Readonly<Record<Partition, readonly string[]>>;
  readonly ids: ReadonlyMap<string, string>;
  readonly queryProofs: ReadonlyMap<ScenarioId, readonly ScenarioQueryProof[]>;
} {
  const ids = new Map<string, string>();
  const queryProofs = new Map<ScenarioId, readonly ScenarioQueryProof[]>();
  const fileNames = new Set<string>();
  const files: Record<Partition, string[]> = { core: [], config: [] };
  for (const pack of GENERATED_SCENARIO_PACKS) {
    for (const item of pack.build()) {
      const partition = item.partition ?? pack.partition;
      const dir = path.join(runDir, partition);
      mkdirSync(dir, { recursive: true });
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
      const outPath = path.join(dir, item.fileName);
      writeFileSync(outPath, `${JSON.stringify(item.scenario)}\n`);
      fileNames.add(fileKey);
      ids.set(item.scenario.id, item.fileName);
      if (item.queryProofs !== undefined) {
        queryProofs.set(item.scenario.id, item.queryProofs);
      }
      files[partition].push(outPath);
    }
  }
  return { files, ids, queryProofs };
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

async function runPartition(
  bin: PinnedTelarBin,
  partition: Partition,
  files: readonly string[],
  repoRoot: string,
  exec: TelarInvoker,
  concurrency: number,
  queryProofs: ReadonlyMap<ScenarioId, readonly ScenarioQueryProof[]>,
  seenScenarioIds: Set<ScenarioId>,
): Promise<{ readonly ok: boolean; readonly records: readonly ScenarioRunRecord[] }> {
  const trailDir = mkdtempSync(path.join(tmpdir(), `telar-trail-${partition}-`));
  try {
    const entries = files.map((file, index) => {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      const header = parseScenarioStoryHeader(parsed, { requireConfig: partition === "config" });
      const { runArgs } = telarRunArgs(parsed, trailDir, {
        baseDir: path.dirname(file),
        forcePlugin: partition === "config",
        configFileName: `${index}.config.json`,
      });
      seenScenarioIds.add(header.id);
      return { file, runArgs, header };
    });
    const checked = await exec(bin, ["check", "scenario", ...files], { cwd: repoRoot });
    if (checked.exitCode !== 0) process.stderr.write(checked.stderr);
    const results = await runWithConcurrency(entries, concurrency, async (entry, index) => {
      const { file, runArgs, header } = entry;
      const out: string[] = [];
      const err: string[] = [];
      if (checked.exitCode !== 0) {
        const checkOne = await exec(bin, ["check", "scenario", file], { cwd: repoRoot });
        if (checkOne.exitCode !== 0) {
          return {
            record: {
              status: "failed",
              id: header.id,
              partition,
              exitCode: checkOne.exitCode,
            } satisfies ScenarioRunRecord,
            out,
            err,
          };
        }
      }
      const trailPath = path.join(trailDir, `${index}.sqlite`);
      const res = await exec(bin, ["scenario", "run", "--trail", trailPath, ...runArgs, file], {
        cwd: repoRoot,
      });
      out.push(res.stdout);
      err.push(res.stderr);
      if (res.exitCode !== 0) {
        return {
          record: (res.exitCode === 2
            ? { status: "unsupported", id: header.id, partition, exitCode: 2 }
            : {
                status: "failed",
                id: header.id,
                partition,
                exitCode: res.exitCode,
              }) satisfies ScenarioRunRecord,
          out,
          err,
        };
      }
      const replay = await exec(bin, ["scenario", "replay", trailPath], { cwd: repoRoot });
      out.push(replay.stdout);
      err.push(replay.stderr);
      if (replay.exitCode !== 0) {
        return {
          record: {
            status: "failed",
            id: header.id,
            partition,
            exitCode: replay.exitCode,
          } satisfies ScenarioRunRecord,
          out,
          err,
        };
      }
      const proofs = queryProofs.get(header.id);
      if (proofs !== undefined && proofs.length > 0) {
        const proofRes = runQueryProofsOnTrail(trailPath, proofs);
        if (!proofRes.ok) {
          const msg =
            proofRes.error instanceof Error ? proofRes.error.message : String(proofRes.error);
          err.push(`Query proof ${proofRes.failedProof} failed for ${header.id}: ${msg}\n`);
          return {
            record: {
              status: "failed",
              id: header.id,
              partition,
              exitCode: 1,
              queryProof: proofRes.failedProof,
            } satisfies ScenarioRunRecord,
            out,
            err,
          };
        }
        return {
          record: {
            status: "passed",
            id: header.id,
            partition,
            stories: header.stories ?? [],
            queryProofs: proofRes.names,
          } satisfies ScenarioRunRecord,
          out,
          err,
        };
      }
      return {
        record: {
          status: "passed",
          id: header.id,
          partition,
          stories: header.stories ?? [],
        } satisfies ScenarioRunRecord,
        out,
        err,
      };
    });
    for (const item of results) {
      for (const s of item.out) process.stdout.write(s);
      for (const s of item.err) process.stderr.write(s);
    }
    const records = results.map((item) => item.record);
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
  readonly invoke?: TelarInvoker;
  readonly concurrency?: number;
  readonly queryProofs?: ReadonlyMap<ScenarioId, readonly ScenarioQueryProof[]>;
}

export interface SuiteResult {
  readonly ok: boolean;
  readonly report: RunReport;
  readonly coverage: StoryCoverageResult;
}

export async function runScenarioSuite(options?: SuiteOptions): Promise<SuiteResult> {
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
      const materialized = materializeScenarios(generatedRunDir);
      for (const [id, proofs] of materialized.queryProofs) {
        allQueryProofs.set(id, proofs);
      }
      const handWritten = listSortedScenarios(path.join(scenariosDir, "core"));
      const handWrittenConfig = listSortedScenarios(path.join(scenariosDir, "config"));
      for (const file of [...handWritten, ...handWrittenConfig]) {
        const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
        const header = parseScenarioStoryHeader(parsed);
        const generatedFile = materialized.ids.get(header.id);
        if (generatedFile !== undefined) {
          throw new Error(
            `Committed scenario ${file} duplicates generated scenario id ${header.id} (${generatedFile}); keep generated scenarios in TypeScript builders only`,
          );
        }
      }
      coreFiles = [...materialized.files.core, ...handWritten].toSorted(byName);
      configFiles = [...materialized.files.config, ...handWrittenConfig].toSorted(byName);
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
    const exec = options?.invoke ?? invokeTelarAsync;
    const concurrency = options?.concurrency ?? availableParallelism();
    const seenScenarioIds = new Set<ScenarioId>();
    const core = await runPartition(
      bin,
      "core",
      coreFiles,
      repoRoot,
      exec,
      concurrency,
      allQueryProofs,
      seenScenarioIds,
    );
    const config =
      configFiles.length > 0
        ? await runPartition(
            bin,
            "config",
            configFiles,
            repoRoot,
            exec,
            concurrency,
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
