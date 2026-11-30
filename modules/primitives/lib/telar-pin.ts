import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import { pathToFileURL } from "node:url";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const defaultRoot = (): string => path.resolve(import.meta.dirname, "../../..");
const COMMIT_RE = /^[0-9a-f]{40}$/;

export const TelarPinSchema: Schema.Struct<{
  readonly repo: typeof Schema.NonEmptyString;
  readonly commit: Schema.String;
  readonly version: typeof Schema.NonEmptyString;
}> = Schema.Struct({
  repo: Schema.NonEmptyString,
  commit: Schema.String.pipe(Schema.check(Schema.isPattern(COMMIT_RE))),
  version: Schema.NonEmptyString,
});
export type TelarPin = typeof TelarPinSchema.Type;
export type TelarBinErrorCode =
  | "INVALID_PIN"
  | "UNTRUSTED_BINARY"
  | "MISSING_CHECKOUT"
  | "COMMIT_MISMATCH"
  | "BUILD_ERROR"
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

export type ResolveTelarOptions = {
  readonly pinPath?: string;
  readonly checkoutDir?: string;
  readonly repoRoot?: string;
};

const decodePin = Schema.decodeUnknownResult(TelarPinSchema);

export function parseTelarPin(raw: unknown): TelarPin {
  const r = decodePin(raw, { onExcessProperty: "error" });
  if (Result.isFailure(r)) throw new TelarBinError("INVALID_PIN", r.failure.message);
  return r.success;
}

export function loadTelarPin(pinPath: string): TelarPin {
  try {
    return parseTelarPin(JSON.parse(readFileSync(pinPath, "utf8")));
  } catch (e: unknown) {
    if (e instanceof TelarBinError) throw e;
    throw new TelarBinError("INVALID_PIN", `Failed to load ${pinPath}: ${String(e)}`);
  }
}

const isDir = (p: string): boolean => existsSync(p) && statSync(p).isDirectory();
const git = (cwd: string, args: readonly string[]): string | undefined => {
  const r = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return r.error === undefined && r.status === 0 ? r.stdout.trim() : undefined;
};

function fetchPinnedCheckout(dir: string, source: string, commit: string): boolean {
  return (
    git(dir, ["init", "-q"]) !== undefined &&
    git(dir, ["fetch", "-q", "--depth", "1", source, commit]) !== undefined &&
    git(dir, ["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", "FETCH_HEAD"]) !==
      undefined
  );
}

function materializePinnedCheckout(root: string, pin: TelarPin): string {
  const pinsDir = path.join(root, ".telar", "pins");
  const dest = path.join(pinsDir, pin.commit);
  if (isDir(dest)) return dest;
  mkdirSync(pinsDir, { recursive: true });
  const sibling = path.resolve(root, "..", "telar");
  const sources = [
    ...(isDir(sibling) ? [pathToFileURL(sibling).href] : []),
    `https://github.com/${pin.repo}.git`,
  ];
  for (const source of sources) {
    const staging = mkdtempSync(path.join(pinsDir, ".fetch-"));
    if (!fetchPinnedCheckout(staging, source, pin.commit)) {
      rmSync(staging, { recursive: true, force: true });
      continue;
    }
    try {
      renameSync(staging, dest);
    } catch (e: unknown) {
      rmSync(staging, { recursive: true, force: true });
      if (!isDir(dest)) throw e;
    }
    return dest;
  }
  throw new TelarBinError(
    "MISSING_CHECKOUT",
    `Checkout missing: could not fetch ${pin.commit} from ${sources.join(", ")}`,
  );
}

export function resolvePinnedTelarCheckout(options?: ResolveTelarOptions): {
  readonly checkoutDir: string;
  readonly pin: TelarPin;
} {
  const cwdPin = existsSync(path.join(process.cwd(), "telar-pin.json"));
  const fallbackRoot = defaultRoot();
  const root = path.resolve(options?.repoRoot ?? (cwdPin ? process.cwd() : fallbackRoot));
  const pin = loadTelarPin(options?.pinPath ?? path.join(root, "telar-pin.json"));
  const env =
    options?.repoRoot === undefined || root === fallbackRoot
      ? process.env["TELAR_CHECKOUT"]
      : undefined;
  const given = options?.checkoutDir ?? env;
  const found =
    given === undefined ? materializePinnedCheckout(root, pin) : path.resolve(root, given);
  if (!isDir(found)) throw new TelarBinError("MISSING_CHECKOUT", `Checkout missing: ${found}`);
  const checkoutDir = realpathSync(found);
  const [top, head, dirty] = [
    git(checkoutDir, ["rev-parse", "--show-toplevel"]),
    git(checkoutDir, ["rev-parse", "HEAD"]),
    git(checkoutDir, ["status", "--porcelain", "--untracked-files=no"]),
  ];
  if (!top || realpathSync(top) !== checkoutDir || head !== pin.commit || dirty !== "") {
    throw new TelarBinError(
      "COMMIT_MISMATCH",
      `Checkout ${checkoutDir} commit mismatch (expected clean ${pin.commit}, got ${head ?? "unknown"})`,
    );
  }
  return { checkoutDir, pin };
}

export function resolvePinnedTelarDesignDir(options?: ResolveTelarOptions): string {
  const { checkoutDir, pin } = resolvePinnedTelarCheckout(options);
  const dir = path.join(checkoutDir, "docs", "design");
  if (!isDir(dir)) throw new TelarBinError("MISSING_DESIGN", `Missing ${dir} for ${pin.commit}`);
  return realpathSync(dir);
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

export function resolvePinnedTelarBin(options?: ResolveTelarOptions): {
  readonly binPath: string;
  readonly pin: TelarPin;
} {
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
  const probe = spawnSync(resolvedBin, ["--version"], { encoding: "utf8" });
  const actual = probe.stdout.trim();
  const expected = `telar ${pin.version}`;
  if (probe.status !== 0 || actual !== expected) {
    throw new TelarBinError(
      "VERSION_MISMATCH",
      `telar binary at ${resolvedBin} failed version check: expected ${JSON.stringify(expected)}, got exit=${String(probe.status)} stdout=${JSON.stringify(actual)}`,
    );
  }
  return { binPath: resolvedBin, pin };
}
