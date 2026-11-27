import { execFileSync } from "node:child_process";
import { accessSync, constants, readFileSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const COMMIT_SHA_PATTERN: RegExp = /^[0-9a-f]{40}$/;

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

export type TelarBinErrorCode =
  | "INVALID_PIN"
  | "MISSING_BINARY"
  | "VERSION_MISMATCH"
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
    if (error instanceof TelarBinError) {
      throw error;
    }
    throw new TelarBinError(
      "INVALID_PIN",
      `Failed to load telar pin at ${pinPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function isExecutableFile(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function execBinary(binPath: string, args: readonly string[], cwd?: string): TelarExecResult {
  try {
    const stdout = execFileSync(binPath, [...args], {
      cwd,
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
    throw new TelarBinError(
      "EXEC_ERROR",
      `Failed to execute ${binPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export interface ResolveTelarOptions {
  readonly pinPath?: string;
  readonly binPath?: string;
  readonly repoRoot?: string;
}

export function resolvePinnedTelarBin(options?: ResolveTelarOptions): PinnedTelarBin {
  const repoRoot = options?.repoRoot ?? process.cwd();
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
  const found = candidates.find(isExecutableFile);
  if (found === undefined) {
    throw new TelarBinError(
      "MISSING_BINARY",
      `Pinned telar binary not found. Checked: ${candidates.join(", ")}`,
    );
  }
  const probe = execBinary(found, ["--version"]);
  const actual = probe.stdout.trim();
  const expected = `telar ${pin.version}`;
  if (probe.exitCode !== 0 || actual !== expected) {
    throw new TelarBinError(
      "VERSION_MISMATCH",
      `telar binary at ${found} failed version check: expected ${JSON.stringify(expected)}, got exit=${probe.exitCode} stdout=${JSON.stringify(actual)}`,
    );
  }
  return new PinnedTelarBin(found, pin);
}

export function invokeTelar(
  bin: PinnedTelarBin,
  args: readonly string[],
  options?: { readonly cwd?: string },
): TelarExecResult {
  return execBinary(bin.binPath, args, options?.cwd);
}
