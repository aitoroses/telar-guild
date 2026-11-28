import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const DEFAULT_ROOT = path.resolve(import.meta.dirname, "../../..");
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
    stdio: ["ignore", "pipe", "pipe"],
  });
  return r.error === undefined && r.status === 0 ? r.stdout.trim() : undefined;
};

export function resolvePinnedTelarCheckout(options?: ResolveTelarOptions): {
  readonly checkoutDir: string;
  readonly pin: TelarPin;
} {
  const cwdPin = existsSync(path.join(process.cwd(), "telar-pin.json"));
  const root = path.resolve(options?.repoRoot ?? (cwdPin ? process.cwd() : DEFAULT_ROOT));
  const pin = loadTelarPin(options?.pinPath ?? path.join(root, "telar-pin.json"));
  const env =
    options?.repoRoot === undefined || root === DEFAULT_ROOT
      ? process.env["TELAR_CHECKOUT"]
      : undefined;
  const dirs = options?.checkoutDir
    ? [path.resolve(root, options.checkoutDir)]
    : env
      ? [path.resolve(root, env)]
      : [path.join(root, ".telar", "src"), path.resolve(root, "..", "telar")];
  const found = dirs.find(isDir);
  if (!found) throw new TelarBinError("MISSING_CHECKOUT", `Checkout missing: ${dirs.join(", ")}`);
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
