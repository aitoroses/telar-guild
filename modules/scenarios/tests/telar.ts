import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { inject } from "vitest";

export const REPO_ROOT: string = path.resolve(import.meta.dirname, "../../..");
export const INSTALL_DIR: string = path.join(REPO_ROOT, "installation");

export interface TelarRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function telar(args: readonly string[], cwd: string = INSTALL_DIR): TelarRun {
  const run = spawnSync(inject("telarBin"), [...args], { cwd, encoding: "utf8" });
  return { exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

/** Runs `scenarios` (specs inline) with `telar test` in a scratch installation whose `install:test` returns them. */
export function telarTest(scenarios: readonly unknown[]): TelarRun {
  const dir = mkdtempSync(path.join(tmpdir(), "guild-telar-test-"));
  try {
    const first: unknown = scenarios[0];
    const spec =
      typeof first === "object" && first !== null && "spec" in first ? first.spec : undefined;
    const tests = scenarios.map((scenario) => ({ scenario }));
    writeFileSync(
      path.join(dir, "installation.mjs"),
      `const spec = ${JSON.stringify(spec)};
const tests = ${JSON.stringify(tests)};
export const fixture = { config: (settings) => settings };
export const declare = { type: "declare", v: 1, name: "fixture", capabilities: [], opens: [], fills: [], wraps: [] };
export function call(frame) {
  const answer = (value) => ({ type: "answer", id: frame.id, value });
  if (frame.point === "install:admit" || frame.point === "install:pack") return answer([]);
  if (frame.point === "install:spec") return answer(spec);
  if (frame.point === "install:test") return answer(tests);
  return { type: "error", id: frame.id, code: "UNKNOWN_POINT", message: frame.point };
}
`,
      "utf8",
    );
    const init = telar(["init", "./installation.mjs"], dir);
    if (init.exitCode !== 0) return init;
    return telar(["test"], dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The loader issues `telar test` reported for `run`: its `INVALID` lines and any refusal. */
export function invalidLines(run: TelarRun): readonly string[] {
  return run.stderr
    .split("\n")
    .filter((line) => line.startsWith("INVALID ") || line.startsWith('{"code"'));
}
