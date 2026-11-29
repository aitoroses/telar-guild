import * as Schema from "effect/Schema";
import { MilestoneSchema, type Milestone } from "../modules/scenarios/index.ts";
import { printCoverageSummary, runScenarioSuite } from "./run-suite.ts";

const decodeMilestone = Schema.decodeUnknownSync(MilestoneSchema);

function parseArgs(argv: readonly string[]): {
  readonly scenariosDir?: string;
  readonly requireMilestone?: Milestone;
} {
  let scenariosDir: string | undefined;
  let requireMilestone: Milestone | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--report") {
      throw new Error(
        "--report is not accepted as a gate input; story coverage is computed from a live pinned telar run",
      );
    } else if (arg === "--scenarios-dir") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        throw new Error("--scenarios-dir requires a path");
      }
      scenariosDir = next;
      i += 1;
    } else if (arg === "--require-milestone") {
      const next = argv[i + 1];
      if (next === undefined) throw new Error("--require-milestone requires A, B, C, or D");
      requireMilestone = decodeMilestone(next);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg ?? ""}`);
    }
  }
  return {
    ...(scenariosDir !== undefined ? { scenariosDir } : {}),
    ...(requireMilestone !== undefined ? { requireMilestone } : {}),
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const result = await runScenarioSuite(args);
  printCoverageSummary(result.coverage, args.requireMilestone);
  if (!result.ok) {
    process.exitCode = 1;
  }
}

await main();
