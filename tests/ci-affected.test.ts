import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function extractAffectedStepScript(): string {
  const workflow = readFileSync(path.join(REPO_ROOT, ".github", "workflows", "ci.yml"), "utf8");
  const lines = workflow.split("\n");
  const stepIndex = lines.findIndex((line) => /^\s*-\s+id:\s+affected\s*$/.test(line));
  if (stepIndex === -1) {
    throw new Error("Could not find affected step in .github/workflows/ci.yml");
  }
  const runOffset = lines.slice(stepIndex + 1).findIndex((line) => /^\s*run:\s*\|\s*$/.test(line));
  if (runOffset === -1) {
    throw new Error("Could not find run block in affected step");
  }
  const runLineIndex = stepIndex + 1 + runOffset;
  const runIndent = lines[runLineIndex]?.match(/^(\s*)/)?.[1]?.length ?? 0;
  const bodyLines: string[] = [];
  let blockIndent: number | undefined;
  for (const line of lines.slice(runLineIndex + 1)) {
    if (line.trim() === "") {
      bodyLines.push("");
      continue;
    }
    const indent = line.match(/^(\s*)/)?.[1]?.length ?? 0;
    if (indent <= runIndent) break;
    blockIndent ??= indent;
    bodyLines.push(line.slice(blockIndent));
  }
  const script = bodyLines.join("\n").trim();
  if (script.length === 0) {
    throw new Error("Extracted empty script from affected step");
  }
  return script;
}

function git(cwd: string, args: readonly string[]): void {
  execFileSync("git", [...args], {
    cwd,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
    stdio: "pipe",
  });
}

function runAffected(cwd: string, script: string, eventName: string): string {
  const outPath = path.join(cwd, ".github-output");
  writeFileSync(outPath, "");
  execFileSync("bash", ["-euo", "pipefail", "-c", script], {
    cwd,
    env: {
      ...process.env,
      EVENT: eventName,
      GITHUB_OUTPUT: outPath,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
    stdio: "pipe",
  });
  return readFileSync(outPath, "utf8").trim();
}

function initRepo(dir: string): void {
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.name", "Test User"]);
  git(dir, ["config", "user.email", "test@example.invalid"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
  git(dir, ["config", "diff.renames", "true"]);
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  mkdirSync(path.join(dir, "scenarios", "core"), { recursive: true });
  mkdirSync(path.join(dir, "scripts"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "guide.md"), "# Guide\n");
  writeFileSync(path.join(dir, "README.md"), "# Repo\n");
  writeFileSync(path.join(dir, "scenarios", "core", "01.scenario.json"), '{"id":"s1"}\n');
  writeFileSync(path.join(dir, "scripts", "helper.ts"), "export const x = 1;\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "base"]);
}

describe("CI docs-only skip (affected step)", () => {
  const script = extractAffectedStepScript();

  it("skips telar jobs on pull_request when only docs/ and *.md files change", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-ci-docs-"));
    try {
      initRepo(dir);
      writeFileSync(path.join(dir, "docs", "guide.md"), "# Updated Guide\n");
      writeFileSync(path.join(dir, "README.md"), "# Updated Repo\n");
      git(dir, ["add", "."]);
      git(dir, ["commit", "-q", "-m", "docs only"]);

      expect(runAffected(dir, script, "pull_request")).toBe("code=false");
      expect(runAffected(dir, script, "push")).toBe("code=true");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs telar jobs when a non-doc file is renamed into docs/ or *.md", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-ci-rename-"));
    try {
      initRepo(dir);
      git(dir, ["mv", "scenarios/core/01.scenario.json", "docs/archived.md"]);
      git(dir, ["commit", "-q", "-m", "rename scenario into docs"]);
      expect(runAffected(dir, script, "pull_request")).toBe("code=true");

      git(dir, ["mv", "scripts/helper.ts", "notes.md"]);
      git(dir, ["commit", "-q", "-m", "rename script to markdown"]);
      expect(runAffected(dir, script, "pull_request")).toBe("code=true");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
