import { spawnSync } from "node:child_process";
import path from "node:path";
import { resolvePinnedTelarBin } from "../../primitives/index.ts";

export const REPO_ROOT: string = path.resolve(import.meta.dirname, "../../..");
export const INSTALL_DIR: string = path.join(REPO_ROOT, "installation");

export interface TelarRun {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

let binPath: string | undefined;

export function telar(args: readonly string[], cwd: string = INSTALL_DIR): TelarRun {
  binPath ??= resolvePinnedTelarBin({ repoRoot: REPO_ROOT }).binPath;
  const run = spawnSync(binPath, [...args], { cwd, encoding: "utf8" });
  return { exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}
