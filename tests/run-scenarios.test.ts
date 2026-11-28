import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunReport } from "../modules/scenarios/index.ts";
import { runNode } from "./script-process.ts";

describe("scenario runner and live story coverage CLI scripts (F2/F8)", () => {
  it("runs repo core and config scenarios, writes a valid RunReport, and passes Milestone A at 11/64 coverage", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-repo-"));
    try {
      const reportPath = path.join(dir, "run-report.json");
      const runRes = runNode([
        "scripts/run-scenarios.ts",
        "--report",
        reportPath,
        "--require-milestone",
        "A",
      ]);
      expect(runRes.exitCode, runRes.stderr).toBe(0);
      const report = parseRunReport(JSON.parse(readFileSync(reportPath, "utf8")));
      expect(report.runs.length).toBeGreaterThanOrEqual(16);
      expect(report.runs.every((r) => r.status === "passed")).toBe(true);
      expect(runRes.stdout.match(/^REPLAY_OK /gm)?.length ?? 0).toBe(report.runs.length);
      expect(runRes.stdout).toContain("Story coverage: 11/64");
      expect(runRes.stdout).toContain("Uncovered stories (53):");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
