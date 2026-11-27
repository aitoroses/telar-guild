import { readFileSync } from "node:fs";
import path from "node:path";
import * as Schema from "effect/Schema";
import {
  MilestoneSchema,
  checkStoryCoverage,
  parseRunReport,
  type Milestone,
} from "../modules/scenarios/index.ts";

const decodeMilestone = Schema.decodeUnknownSync(MilestoneSchema);

function parseArgs(argv: readonly string[]): {
  readonly reportPath: string;
  readonly requireMilestone?: Milestone;
} {
  let reportPath = ".telar/run-report.json";
  let requireMilestone: Milestone | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--report") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        throw new Error("--report requires a path");
      }
      reportPath = next;
      i += 1;
    } else if (arg === "--require-milestone") {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error("--require-milestone requires A, B, C, or D");
      }
      requireMilestone = decodeMilestone(next);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg ?? ""}`);
    }
  }
  return { reportPath, ...(requireMilestone !== undefined ? { requireMilestone } : {}) };
}

function main(): void {
  const { reportPath, requireMilestone } = parseArgs(process.argv.slice(2));
  const raw: unknown = JSON.parse(readFileSync(path.resolve(process.cwd(), reportPath), "utf8"));
  const coverage = checkStoryCoverage(
    parseRunReport(raw).runs,
    requireMilestone !== undefined ? { upToMilestone: requireMilestone } : undefined,
  );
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
  if (!coverage.ok) {
    process.exitCode = 1;
  }
}

main();
