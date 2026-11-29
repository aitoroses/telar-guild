import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import {
  TelarBinError,
  resolvePinnedTelarCheckout,
  type ResolveTelarOptions,
  type TelarPin,
} from "../../primitives/index.ts";

export class PinnedTelarBin {
  readonly #binPath: string;
  readonly #pin: TelarPin;
  constructor(binPath: string, pin: TelarPin) {
    this.#binPath = binPath;
    this.#pin = pin;
  }
  get binPath(): string {
    return this.#binPath;
  }
  get pin(): TelarPin {
    return this.#pin;
  }
}

export interface TelarExecResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

function execBinary(binPath: string, args: readonly string[], cwd?: string): TelarExecResult {
  const res = spawnSync(binPath, [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.error !== undefined) {
    throw new TelarBinError("EXEC_ERROR", `Failed to execute ${binPath}: ${res.error.message}`);
  }
  return { exitCode: res.status ?? 1, stdout: res.stdout, stderr: res.stderr };
}

function extractBuiltTelarPath(cargoJsonLines: string): string | undefined {
  let found: string | undefined;
  for (const line of cargoJsonLines.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!Predicate.isObject(parsed) || Array.isArray(parsed)) continue;
    const rec: Readonly<Record<string, unknown>> = parsed;
    if (rec["reason"] !== "compiler-artifact" || typeof rec["executable"] !== "string") continue;
    const target = rec["target"];
    if (!Predicate.isObject(target) || Array.isArray(target)) continue;
    const targetRec: Readonly<Record<string, unknown>> = target;
    if (
      targetRec["name"] === "telar" &&
      Array.isArray(targetRec["kind"]) &&
      targetRec["kind"].includes("bin")
    ) {
      found = rec["executable"];
    }
  }
  return found;
}

export function resolvePinnedTelarBin(options?: ResolveTelarOptions): PinnedTelarBin {
  const envBin = process.env["TELAR_BIN"];
  if (envBin !== undefined && envBin.length > 0) {
    throw new TelarBinError(
      "UNTRUSTED_BINARY",
      `Pre-existing TELAR_BIN (${envBin}) is not accepted; telar is built via cargo build --locked from the pinned checkout`,
    );
  }
  if (options !== undefined && Object.hasOwn(options, "binPath")) {
    throw new TelarBinError(
      "UNTRUSTED_BINARY",
      "Pre-existing binPath is not accepted; pass checkoutDir to build from the pinned checkout",
    );
  }
  const { checkoutDir, pin } = resolvePinnedTelarCheckout(options);
  const buildDir = path.join(checkoutDir, "target");
  const guildDir = path.join(buildDir, "guild");
  mkdirSync(guildDir, { recursive: true });
  const artifactDir = mkdtempSync(path.join(guildDir, "build-"));
  const resolvedBin = path.join(guildDir, "telar");
  try {
    const build = spawnSync(
      "cargo",
      ["build", "--locked", "--bin", "telar", "--target-dir", artifactDir, "--message-format=json"],
      {
        cwd: checkoutDir,
        env: { ...process.env, CARGO_BUILD_BUILD_DIR: buildDir },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    if (build.error !== undefined || build.status !== 0) {
      throw new TelarBinError(
        "BUILD_ERROR",
        `cargo build --locked failed in ${checkoutDir}: ${build.error?.message ?? build.stderr.trim()}`,
      );
    }
    const builtPath = extractBuiltTelarPath(build.stdout);
    if (builtPath === undefined) {
      throw new TelarBinError(
        "BUILD_ERROR",
        `cargo build --locked in ${checkoutDir} produced no telar binary artifact`,
      );
    }
    renameSync(builtPath, resolvedBin);
  } finally {
    rmSync(artifactDir, { recursive: true, force: true });
  }
  const probe = execBinary(resolvedBin, ["--version"]);
  const actual = probe.stdout.trim();
  const expected = `telar ${pin.version}`;
  if (probe.exitCode !== 0 || actual !== expected) {
    throw new TelarBinError(
      "VERSION_MISMATCH",
      `telar binary at ${resolvedBin} failed version check: expected ${JSON.stringify(expected)}, got exit=${probe.exitCode} stdout=${JSON.stringify(actual)}`,
    );
  }
  return new PinnedTelarBin(resolvedBin, pin);
}

export function invokeTelar(
  bin: PinnedTelarBin,
  args: readonly string[],
  options?: { readonly cwd?: string },
): TelarExecResult {
  return execBinary(bin.binPath, args, options?.cwd);
}

export function invokeTelarAsync(
  bin: PinnedTelarBin,
  args: readonly string[],
  options?: { readonly cwd?: string },
): Promise<TelarExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin.binPath, [...args], {
      cwd: options?.cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutChunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });
    child.on("error", (err) => {
      reject(new TelarBinError("EXEC_ERROR", `Failed to execute ${bin.binPath}: ${err.message}`));
    });
    child.on("close", (code) => {
      resolve({
        exitCode: code ?? 1,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}
