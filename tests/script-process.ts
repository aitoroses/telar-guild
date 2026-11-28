import { spawnSync } from "node:child_process";
import path from "node:path";

export const REPO_ROOT: string = path.resolve(import.meta.dirname, "..");

export function runNode(args: readonly string[]): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const res = spawnSync(process.execPath, [...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error !== undefined) throw res.error;
  return { exitCode: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}
