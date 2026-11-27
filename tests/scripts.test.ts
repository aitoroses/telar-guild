import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunReport } from "../modules/scenarios/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function runNode(args: readonly string[]): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  try {
    const stdout = execFileSync(process.execPath, [...args], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    if (typeof error === "object" && error !== null && "status" in error) {
      const rec: {
        readonly status?: unknown;
        readonly stdout?: unknown;
        readonly stderr?: unknown;
      } = error;
      return {
        exitCode: typeof rec.status === "number" ? rec.status : 1,
        stdout: typeof rec.stdout === "string" ? rec.stdout : "",
        stderr: typeof rec.stderr === "string" ? rec.stderr : "",
      };
    }
    throw error;
  }
}

describe("scenario runner and story coverage CLI scripts", () => {
  it("runs scenarios/core/ skipping absent scenarios/config/ (BN1) and enforces --require-milestone A", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-scripts-"));
    try {
      const reportPath = path.join(dir, "run-report.json");
      const runRes = runNode(["scripts/run-scenarios.ts", "--report", reportPath]);
      expect(runRes.exitCode, runRes.stderr).toBe(0);
      const parsed: unknown = JSON.parse(readFileSync(reportPath, "utf8"));
      const report = parseRunReport(parsed);
      expect(report.runs.length).toBeGreaterThanOrEqual(1);
      expect(report.runs.every((r) => r.status === "passed")).toBe(true);

      const summary = runNode(["scripts/check-stories.ts", "--report", reportPath]);
      expect(summary.exitCode).toBe(0);
      expect(summary.stdout).toContain("Story coverage: 0/64");
      expect(summary.stdout).toContain("Uncovered stories (64):");

      const gatedFail = runNode([
        "scripts/check-stories.ts",
        "--report",
        reportPath,
        "--require-milestone",
        "A",
      ]);
      expect(gatedFail.exitCode).toBe(1);
      expect(gatedFail.stderr).toContain("story-1");
      expect(gatedFail.stderr).toContain("story-51");

      const fullReportPath = path.join(dir, "full-a.json");
      writeFileSync(
        fullReportPath,
        JSON.stringify({
          format: "telar-guild.run-report/1",
          runs: [
            {
              status: "passed",
              id: "core/milestone-a",
              partition: "core",
              stories: [
                "story-1",
                "story-2",
                "story-3",
                "story-4",
                "story-5",
                "story-6",
                "story-7",
              ],
            },
            {
              status: "passed",
              id: "config/milestone-a",
              partition: "config",
              stories: ["story-48", "story-49", "story-50", "story-51"],
            },
          ],
        }),
      );
      const gatedPass = runNode([
        "scripts/check-stories.ts",
        "--report",
        fullReportPath,
        "--require-milestone",
        "A",
      ]);
      expect(gatedPass.exitCode, gatedPass.stderr).toBe(0);
      expect(gatedPass.stdout).toContain("Story coverage: 11/64");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
