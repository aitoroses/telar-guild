import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunReport } from "../modules/scenarios/index.ts";
import { runNode, writeSuiteFixture } from "./suite-fixtures.ts";

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("runs core and config scenarios, writes a valid RunReport, and reports live coverage", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-run-"));
    try {
      const scenariosDir = writeSuiteFixture(path.join(dir, "scenarios"));
      const reportPath = path.join(dir, "run-report.json");
      const runRes = runNode([
        "scripts/run-scenarios.ts",
        "--scenarios-dir",
        scenariosDir,
        "--report",
        reportPath,
      ]);
      expect(runRes.exitCode, runRes.stderr).toBe(0);
      const report = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
      expect(report.runs.map((r) => [r.partition, r.status])).toEqual([
        ["core", "passed"],
        ["config", "passed"],
      ]);
      expect(runRes.stdout.match(/^REPLAY_OK /gm)?.length ?? 0).toBe(report.runs.length);
      expect(runRes.stdout).toContain("Story coverage: 2/64");
      expect(runRes.stdout).toContain("Uncovered stories (62):");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
