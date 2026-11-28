import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const COMMIT_SHA_PATTERN: RegExp = /^[0-9a-f]{40}$/;
const SHA256_HEX_PATTERN: RegExp = /^[0-9a-f]{64}$/;

export const TelarPinSchema: Schema.Struct<{
  readonly repo: typeof Schema.NonEmptyString;
  readonly commit: Schema.String;
  readonly version: typeof Schema.NonEmptyString;
}> = Schema.Struct({
  repo: Schema.NonEmptyString,
  commit: Schema.String.pipe(Schema.check(Schema.isPattern(COMMIT_SHA_PATTERN))),
  version: Schema.NonEmptyString,
});
export type TelarPin = typeof TelarPinSchema.Type;

const TelarManifestSchema = Schema.Struct({
  repo: Schema.NonEmptyString,
  commit: Schema.String.pipe(Schema.check(Schema.isPattern(COMMIT_SHA_PATTERN))),
  binSha256: Schema.String.pipe(Schema.check(Schema.isPattern(SHA256_HEX_PATTERN))),
});

export type TelarBinErrorCode =
  | "INVALID_PIN"
  | "MISSING_BINARY"
  | "COMMIT_MISMATCH"
  | "VERSION_MISMATCH"
  | "MISSING_DESIGN"
  | "EXEC_ERROR";

export class TelarBinError extends Error {
  override readonly name: string = "TelarBinError";
  readonly code: TelarBinErrorCode;
  constructor(code: TelarBinErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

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

const decodePin = Schema.decodeUnknownResult(TelarPinSchema);
const decodeManifest = Schema.decodeUnknownResult(TelarManifestSchema);

export function parseTelarPin(raw: unknown): TelarPin {
  const result = decodePin(raw, { onExcessProperty: "error" });
  if (Result.isFailure(result)) {
    throw new TelarBinError("INVALID_PIN", `Invalid telar-pin.json: ${result.failure.message}`);
  }
  return result.success;
}

export function loadTelarPin(pinPath: string): TelarPin {
  try {
    return parseTelarPin(JSON.parse(readFileSync(pinPath, "utf8")));
  } catch (error: unknown) {
    if (error instanceof TelarBinError) throw error;
    throw new TelarBinError(
      "INVALID_PIN",
      `Failed to load telar pin at ${pinPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function tryRealpath(candidate: string): string | undefined {
  try {
    return realpathSync(candidate);
  } catch {
    return undefined;
  }
}

function isExecutableFile(candidate: string): boolean {
  try {
    if (!statSync(candidate).isFile()) return false;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isDirectory(candidate: string): boolean {
  try {
    return statSync(candidate).isDirectory();
  } catch {
    return false;
  }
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

function runGit(cwd: string, args: readonly string[]): string | undefined {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return res.error === undefined && res.status === 0 ? res.stdout.trim() : undefined;
}

function readTrustedManifest(
  repoRoot: string,
  pin: TelarPin,
): { readonly binSha256: string } | undefined {
  try {
    const raw: unknown = JSON.parse(
      readFileSync(path.join(repoRoot, ".telar", "manifest.json"), "utf8"),
    );
    const decoded = decodeManifest(raw, { onExcessProperty: "error" });
    if (
      Result.isFailure(decoded) ||
      decoded.success.repo !== pin.repo ||
      decoded.success.commit !== pin.commit
    ) {
      return undefined;
    }
    return { binSha256: decoded.success.binSha256 };
  } catch {
    return undefined;
  }
}

function verifyProvisionedBin(absBin: string, repoRoot: string, pin: TelarPin): boolean {
  const provisioned = tryRealpath(path.join(repoRoot, ".telar", "bin", "telar"));
  if (provisioned === undefined || absBin !== provisioned) return false;
  const manifest = readTrustedManifest(repoRoot, pin);
  const digest = createHash("sha256").update(readFileSync(absBin)).digest("hex");
  if (manifest === undefined || digest !== manifest.binSha256) {
    throw new TelarBinError(
      "COMMIT_MISMATCH",
      `Provisioned telar binary at ${absBin} failed manifest verification for ${pin.commit}`,
    );
  }
  return true;
}

function verifyCheckoutBin(absBin: string, pin: TelarPin): void {
  const topRaw = runGit(path.dirname(absBin), ["rev-parse", "--show-toplevel"]);
  const toplevel = topRaw !== undefined ? tryRealpath(topRaw) : undefined;
  const targetDir =
    toplevel !== undefined ? `${path.join(toplevel, "target")}${path.sep}` : undefined;
  if (toplevel === undefined || targetDir === undefined || !absBin.startsWith(targetDir)) {
    throw new TelarBinError(
      "COMMIT_MISMATCH",
      `telar binary at ${absBin} is not a trusted build for pinned commit ${pin.commit}`,
    );
  }
  const head = runGit(toplevel, ["rev-parse", "HEAD"]);
  if (head !== pin.commit) {
    throw new TelarBinError(
      "COMMIT_MISMATCH",
      `telar checkout at ${toplevel} has commit mismatch: expected ${pin.commit}, got ${head ?? "unknown"}`,
    );
  }
}

export interface ResolveTelarOptions {
  readonly pinPath?: string;
  readonly binPath?: string;
  readonly repoRoot?: string;
}

export function resolvePinnedTelarBin(options?: ResolveTelarOptions): PinnedTelarBin {
  const repoRoot = path.resolve(options?.repoRoot ?? process.cwd());
  const pin = loadTelarPin(options?.pinPath ?? path.join(repoRoot, "telar-pin.json"));
  const envBin = process.env["TELAR_BIN"];
  const candidates: readonly string[] =
    options?.binPath !== undefined
      ? [options.binPath]
      : envBin !== undefined && envBin.length > 0
        ? [envBin]
        : [
            path.join(repoRoot, ".telar", "bin", "telar"),
            path.resolve(repoRoot, "..", "telar", "target", "release", "telar"),
            path.resolve(repoRoot, "..", "telar", "target", "debug", "telar"),
          ];
  const resolvedBin = candidates
    .map((candidate) => tryRealpath(path.resolve(repoRoot, candidate)))
    .find((abs): abs is string => abs !== undefined && isExecutableFile(abs));
  if (resolvedBin === undefined) {
    throw new TelarBinError(
      "MISSING_BINARY",
      `Pinned telar binary not found. Checked: ${candidates.join(", ")}`,
    );
  }
  if (!verifyProvisionedBin(resolvedBin, repoRoot, pin)) {
    verifyCheckoutBin(resolvedBin, pin);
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

export function resolvePinnedTelarDesignDir(options?: ResolveTelarOptions): string {
  const repoRoot = path.resolve(options?.repoRoot ?? process.cwd());
  const pin = loadTelarPin(options?.pinPath ?? path.join(repoRoot, "telar-pin.json"));
  const cached = path.join(repoRoot, ".telar", "design");
  if (readTrustedManifest(repoRoot, pin) !== undefined && isDirectory(cached)) {
    const real = tryRealpath(cached);
    if (real !== undefined) return real;
  }
  const bin = resolvePinnedTelarBin(options);
  const topRaw = runGit(path.dirname(bin.binPath), ["rev-parse", "--show-toplevel"]);
  const designDir = topRaw !== undefined ? path.join(topRaw, "docs", "design") : undefined;
  const real =
    designDir !== undefined && isDirectory(designDir) ? tryRealpath(designDir) : undefined;
  if (real === undefined) {
    throw new TelarBinError(
      "MISSING_DESIGN",
      `Pinned telar design directory not found for commit ${pin.commit}`,
    );
  }
  return real;
}

export function invokeTelar(
  bin: PinnedTelarBin,
  args: readonly string[],
  options?: { readonly cwd?: string },
): TelarExecResult {
  return execBinary(bin.binPath, args, options?.cwd);
}
