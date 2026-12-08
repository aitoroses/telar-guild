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

export function telar(
  args: readonly string[],
  cwd: string = INSTALL_DIR,
  env: NodeJS.ProcessEnv = process.env,
): TelarRun {
  const run = spawnSync(inject("telarBin"), [...args], { cwd, env, encoding: "utf8" });
  return { exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

export function isolatedTelarEnv(
  dir: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const { TELAR_SEAT: _droppedSeat, ...rest } = baseEnv;
  return {
    ...rest,
    XDG_CONFIG_HOME: path.join(dir, ".xdg-config"),
    XDG_DATA_HOME: path.join(dir, ".xdg-data"),
    XDG_STATE_HOME: path.join(dir, ".xdg-state"),
    XDG_CACHE_HOME: path.join(dir, ".xdg-cache"),
  };
}

/** Runs `scenarios` (specs inline) with `telar test` in a scratch `defineInstallation` whose `test` returns them. */
export function telarTest(scenarios: readonly unknown[]): TelarRun {
  const dir = mkdtempSync(path.join(tmpdir(), "guild-telar-test-"));
  try {
    const first: unknown = scenarios[0];
    const spec =
      typeof first === "object" && first !== null && "spec" in first ? first.spec : undefined;
    const tests = scenarios.map((scenario) => ({ scenario }));
    writeFileSync(
      path.join(dir, "installation.ts"),
      `import { defineInstallation } from "telar/spec";
import { commandObserver, githubChecksObserver, githubPullObserver, httpStatusObserver, instanceCaseObserver } from "telar/std";

export const fixture = defineInstallation({
  name: "fixture",
  capabilities: ["process", "network", "read"],
  observers: [commandObserver, githubChecksObserver, githubPullObserver, httpStatusObserver, instanceCaseObserver],
  spec: () => (${JSON.stringify(spec)}),
  test: () => ${JSON.stringify(tests)},
});
export const declare = fixture.declare;
export const call = fixture.call;
`,
      "utf8",
    );
    const xdgEnv = isolatedTelarEnv(dir);
    const init = telar(["init", "./installation.ts"], dir, xdgEnv);
    if (init.exitCode !== 0) return init;
    return telar(["test"], dir, xdgEnv);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The loader issues `telar test` reported for `run`: its `INVALID` lines and any refusal. */
export function invalidLines(run: TelarRun): readonly string[] {
  return [
    ...run.stderr.split("\n").filter((line) => line.startsWith("INVALID ")),
    ...run.stdout.split("\n").filter((line) => line.startsWith("error: ")),
  ];
}
