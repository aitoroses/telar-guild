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
import {
  checkStoryCoverage,
  invokeTelar,
  parseScenarioStoryHeader,
  resolvePinnedTelarBin,
  type Milestone,
  type Partition,
  type PinnedTelarBin,
  type RunReport,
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

function runPartition(
  bin: PinnedTelarBin,
  partition: Partition,
  files: readonly string[],
  pluginArgs: readonly string[],
  repoRoot: string,
  exec: typeof invokeTelar,
): { readonly ok: boolean; readonly records: readonly ScenarioRunRecord[] } {
  const headers = files.map((file) => {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return {
      file,
      header: parseScenarioStoryHeader(parsed, { requireConfig: partition === "config" }),
    };
  });
  const checked = exec(bin, ["check", "scenario", ...files], { cwd: repoRoot });
  if (checked.exitCode !== 0) process.stderr.write(checked.stderr);
  const trailDir = mkdtempSync(path.join(tmpdir(), `telar-trail-${partition}-`));
  try {
    const records: ScenarioRunRecord[] = headers.map(({ file, header }, index) => {
      if (checked.exitCode !== 0) {
        const checkOne = exec(bin, ["check", "scenario", file], { cwd: repoRoot });
        if (checkOne.exitCode !== 0) {
          return { status: "failed", id: header.id, partition, exitCode: checkOne.exitCode };
        }
      }
      const trailPath = path.join(trailDir, `${index}.sqlite`);
      const res = exec(bin, ["scenario", "run", "--trail", trailPath, ...pluginArgs, file], {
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
}

export interface SuiteResult {
  readonly ok: boolean;
  readonly report: RunReport;
  readonly coverage: StoryCoverageResult;
}

export function runScenarioSuite(options?: SuiteOptions): SuiteResult {
  const repoRoot = path.resolve(options?.repoRoot ?? process.cwd());
  const scenariosDir = path.resolve(repoRoot, options?.scenariosDir ?? "scenarios");
  const coreFiles = listSortedScenarios(path.join(scenariosDir, "core"));
  if (coreFiles.length === 0) {
    throw new Error(`${path.join(scenariosDir, "core")} has no *.scenario.json files`);
  }
  const bin = resolvePinnedTelarBin({ repoRoot });
  const exec = options?.invoke ?? invokeTelar;
  const core = runPartition(bin, "core", coreFiles, [], repoRoot, exec);
  const configFiles = listSortedScenarios(path.join(scenariosDir, "config"));
  const config =
    configFiles.length > 0
      ? runPartition(
          bin,
          "config",
          configFiles,
          ["--plugin", "guild", "--exec", "node", "--arg", "scripts/guild-config-plugin.ts", "--"],
          repoRoot,
          exec,
        )
      : { ok: true, records: [] };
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
