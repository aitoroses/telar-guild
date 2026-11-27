import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  invokeTelar,
  parseScenarioStoryHeader,
  resolvePinnedTelarBin,
  type Partition,
  type RunReport,
  type ScenarioRunRecord,
} from "../modules/scenarios/index.ts";

function parseReportPath(argv: readonly string[]): string {
  const idx = argv.indexOf("--report");
  if (idx === -1) {
    return ".telar/run-report.json";
  }
  const next = argv[idx + 1];
  if (next === undefined || next.startsWith("-")) {
    throw new Error("--report requires a path");
  }
  return next;
}

function listSortedScenarios(dir: string): readonly string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith(".scenario.json"))
        .toSorted()
        .map((name) => path.join(dir, name))
    : [];
}

function runPartition(
  partition: Partition,
  files: readonly string[],
  pluginArgs: readonly string[],
  repoRoot: string,
): { readonly ok: boolean; readonly records: readonly ScenarioRunRecord[] } {
  const bin = resolvePinnedTelarBin({ repoRoot });
  const checked = invokeTelar(bin, ["check", "scenario", ...files], { cwd: repoRoot });
  if (checked.exitCode !== 0) {
    process.stderr.write(checked.stderr);
  }
  const batchRun = invokeTelar(bin, ["scenario", "run", ...pluginArgs, ...files], {
    cwd: repoRoot,
  });
  process.stdout.write(batchRun.stdout);
  process.stderr.write(batchRun.stderr);
  const headers = files.map((file) => {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return { file, header: parseScenarioStoryHeader(parsed) };
  });
  if (checked.exitCode === 0 && batchRun.exitCode === 0) {
    return {
      ok: true,
      records: headers.map(({ header }) => ({
        status: "passed",
        id: header.id,
        partition,
        stories: header.stories ?? [],
      })),
    };
  }
  return {
    ok: false,
    records: headers.map(({ file, header }) => {
      const res = invokeTelar(bin, ["scenario", "run", ...pluginArgs, file], { cwd: repoRoot });
      if (res.exitCode === 0) {
        return { status: "passed", id: header.id, partition, stories: header.stories ?? [] };
      }
      return res.exitCode === 2
        ? { status: "unsupported", id: header.id, partition, exitCode: 2 }
        : { status: "failed", id: header.id, partition, exitCode: res.exitCode };
    }),
  };
}

function main(): void {
  const repoRoot = process.cwd();
  const reportPath = path.resolve(repoRoot, parseReportPath(process.argv.slice(2)));
  const coreFiles = listSortedScenarios(path.join(repoRoot, "scenarios", "core"));
  if (coreFiles.length === 0) {
    throw new Error("scenarios/core/ has no *.scenario.json files");
  }
  const core = runPartition("core", coreFiles, [], repoRoot);
  const configFiles = listSortedScenarios(path.join(repoRoot, "scenarios", "config"));
  const config =
    configFiles.length > 0
      ? runPartition(
          "config",
          configFiles,
          ["--plugin", "guild", "--exec", "node", "--arg", "scripts/guild-config-plugin.ts", "--"],
          repoRoot,
        )
      : { ok: true, records: [] };
  const report: RunReport = {
    format: "telar-guild.run-report/1",
    runs: [...core.records, ...config.records],
  };
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  if (!core.ok || !config.ok) {
    process.exitCode = 1;
  }
}

main();
