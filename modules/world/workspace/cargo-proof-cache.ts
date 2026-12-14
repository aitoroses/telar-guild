import * as Predicate from "effect/Predicate";
import { RuntimeError, type RunnerSeatRef, type WorldPowers } from "telar/spec";
import { isRepositoryWorker } from "../../primitives/index.ts";
import { projectCargoProofCacheEnabled, seatProject } from "./index.ts";

export const CACHEDIR_TAG_SIGNATURE = "Signature: 8a477f597d28d172789f06886806bc55";

const INCOMPATIBLE_CARGO_ENV_KEYS = [
  "CARGO_TARGET_DIR",
  "CARGO_BUILD_BUILD_DIR",
  "CARGO_BUILD_TARGET_DIR",
] as const;

const SAFE_PROJECT_ID_RE = /^[a-z][a-z0-9-]*$/;
const CANONICAL_SEAT_RE = /^s-([0-9]{6,20})$/;
const MAX_U64 = 18_446_744_073_709_551_615n;

const RESERVED_CHILDREN = [
  { slot: "intermediates", rel: "intermediates" },
  { slot: "darwin-check", rel: "darwin-check" },
  { slot: "isolated", rel: "isolated" },
  { slot: "isolated/intermediates", rel: "isolated/intermediates" },
  { slot: "isolated/darwin-check", rel: "isolated/darwin-check" },
] as const;

interface CargoProofCachePlan {
  readonly project: string;
  readonly seat: string;
  readonly relativeRoot: string;
  readonly targetDir: string;
  readonly buildDir: string;
  readonly darwinCheckDir: string;
  readonly isolatedDir: string;
  readonly isolatedBuildDir: string;
  readonly isolatedDarwinCheckDir: string;
  readonly reservedDirs: readonly {
    readonly slot: string;
    readonly relativePath: string;
    readonly absolutePath: string;
  }[];
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

function normalizeCacheRoot(raw: string | undefined): string | undefined {
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  if (!raw.startsWith("/") || raw.includes("\\") || hasControlChar(raw)) return undefined;
  const trimmed = raw.replace(/\/+$/, "");
  if (trimmed.length === 0) return undefined;
  const segments = trimmed.slice(1).split("/");
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) return undefined;
  return trimmed;
}

function failCargoCache(
  code: string,
  seat: RunnerSeatRef,
  target: string,
  reason: string,
  fix: string,
): never {
  throw new RuntimeError(
    code,
    `cargoProofCache blocked for role=${seat.role} seat=${seat.seat} (${target}): ${reason}. Fix: ${fix}`,
  );
}

/**
 * Validates a canonical Telar seat id: lowercase `s-` followed by an unsigned 64-bit decimal
 * integer with minimum width 6 and exact round-trip formatting (no extra leading zeros, aliases,
 * prefixes, traversal, or u64 overflow).
 */
export function parseCanonicalSeatId(seatId: string): string | undefined {
  const match = CANONICAL_SEAT_RE.exec(seatId);
  if (match === null) return undefined;
  const digits = match[1];
  if (digits === undefined) return undefined;
  const numeric = BigInt(digits);
  if (numeric > MAX_U64) return undefined;
  const roundTrip = `s-${numeric.toString(10).padStart(6, "0")}`;
  return roundTrip === seatId ? seatId : undefined;
}

export function findIncompatibleCargoEnvKeys(
  env: Readonly<Record<string, unknown>> | undefined,
): readonly string[] {
  if (env === undefined || !Predicate.isObject(env) || Array.isArray(env)) return [];
  return INCOMPATIBLE_CARGO_ENV_KEYS.filter((key) => Object.hasOwn(env, key));
}

export function cargoCacheDirTag(project: string, seat: string, slot: string): string {
  return [
    CACHEDIR_TAG_SIGNATURE,
    "# This file is a cache directory tag created by telar-guild.",
    "# For information about cache directory tags, see https://bford.info/cachedir/",
    "# owner: guild/cargo-proof-cache",
    `# project: ${project}`,
    `# seat: ${seat}`,
    `# slot: ${slot}`,
    "",
  ].join("\n");
}

export function cargoAllocationReceipt(plan: CargoProofCachePlan): string {
  return (
    `Assigned Cargo cache: CARGO_TARGET_DIR=${plan.targetDir} CARGO_BUILD_BUILD_DIR=${plan.buildDir}; ` +
    `reserved: ${plan.darwinCheckDir}, ${plan.isolatedDir}, ${plan.isolatedBuildDir}, ${plan.isolatedDarwinCheckDir}.`
  );
}

/**
 * Derives a readonly per-seat Cargo cache plan using `read` and `roots` only. Returns `undefined`
 * without touching cache for ineligible roles, unbound seats, or projects without
 * `cargoProofCache: true`. Throws `RuntimeError` before launch on conflicting profile env,
 * malformed identity, or unavailable/unsafe cache root.
 */
export function deriveCargoProofCachePlan(
  seat: RunnerSeatRef,
  profileEnv: Readonly<Record<string, unknown>> | undefined,
  powers: Pick<WorldPowers, "read" | "roots">,
): CargoProofCachePlan | undefined {
  if (!isRepositoryWorker(seat.role)) return undefined;
  const project = seatProject(seat, powers);
  if (project === undefined) return undefined;
  if (!projectCargoProofCacheEnabled(project, powers)) return undefined;

  const conflictKeys = findIncompatibleCargoEnvKeys(profileEnv);
  if (conflictKeys.length > 0) {
    const keyList = conflictKeys.join(", ");
    failCargoCache(
      "CARGO_PROOF_CACHE_ENV_CONFLICT",
      seat,
      `key=${keyList}`,
      `profile cfg.env sets incompatible Cargo output override (${keyList})`,
      `Remove ${keyList} from the profile's cfg.env so guild/runtime/acp/1 assigns isolated per-seat paths.`,
    );
  }

  if (!SAFE_PROJECT_ID_RE.test(project)) {
    failCargoCache(
      "CARGO_PROOF_CACHE_INVALID_IDENTITY",
      seat,
      `path=project:${project}`,
      `project id ${JSON.stringify(project)} is not a safe portable cache segment`,
      "Use a lowercase identifier matching ^[a-z][a-z0-9-]*$ for projects[].id.",
    );
  }

  const canonicalSeat = parseCanonicalSeatId(seat.seat);
  if (canonicalSeat === undefined) {
    failCargoCache(
      "CARGO_PROOF_CACHE_INVALID_IDENTITY",
      seat,
      `path=seat:${seat.seat}`,
      `seat id ${JSON.stringify(seat.seat)} is not a canonical unsigned 64-bit s-<digits> seat id`,
      "Launch with a canonical Telar seat id such as s-000804 (minimum 6 digits, no extra padding, prefix, or traversal).",
    );
  }

  const rawCacheRoot = powers.roots["cache"];
  const cacheRoot = normalizeCacheRoot(rawCacheRoot);
  if (cacheRoot === undefined) {
    failCargoCache(
      "CARGO_PROOF_CACHE_UNAVAILABLE",
      seat,
      `path=${rawCacheRoot ?? "roots/cache"}`,
      rawCacheRoot === undefined || rawCacheRoot.length === 0
        ? 'granted root "cache" is unavailable on WorldPowers'
        : `granted root "cache" path ${JSON.stringify(rawCacheRoot)} is not a clean absolute path`,
      'Grant roots: [{ root: "cache" }] and files: [{ root: "cache", mode: "read-write" }] to guild under a clean absolute state directory.',
    );
  }

  const relativeRoot = `${project}/cargo-target-${canonicalSeat}`;
  const targetDir = `${cacheRoot}/${relativeRoot}`;
  const buildDir = `${targetDir}/intermediates`;
  const darwinCheckDir = `${targetDir}/darwin-check`;
  const isolatedDir = `${targetDir}/isolated`;
  const isolatedBuildDir = `${targetDir}/isolated/intermediates`;
  const isolatedDarwinCheckDir = `${targetDir}/isolated/darwin-check`;
  const reservedDirs = Object.freeze([
    Object.freeze({ slot: "root", relativePath: relativeRoot, absolutePath: targetDir }),
    ...RESERVED_CHILDREN.map(({ slot, rel }) =>
      Object.freeze({
        slot,
        relativePath: `${relativeRoot}/${rel}`,
        absolutePath: `${targetDir}/${rel}`,
      }),
    ),
  ]);

  return Object.freeze({
    project,
    seat: canonicalSeat,
    relativeRoot,
    targetDir,
    buildDir,
    darwinCheckDir,
    isolatedDir,
    isolatedBuildDir,
    isolatedDarwinCheckDir,
    reservedDirs,
  });
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function checkWritablePrefix(
  relPath: string | undefined,
  absPath: string,
  seat: RunnerSeatRef,
  powers: Pick<WorldPowers, "files">,
): void {
  try {
    powers.files.checkWritable("cache", relPath);
  } catch (err) {
    failCargoCache(
      "CARGO_PROOF_CACHE_UNSAFE_PATH",
      seat,
      `path=${absPath}`,
      `cache prefix is not safely writable: ${errorText(err)}`,
      `Ensure ${absPath} and every ancestor under roots/cache are real writable directories (no symlinks) with read-write cache files grant.`,
    );
  }
}

interface PendingTagWrite {
  readonly entry: CargoProofCachePlan["reservedDirs"][number];
  readonly tagRel: string;
  readonly expectedTag: string;
}

function inspectTaggedDirectory(
  entry: CargoProofCachePlan["reservedDirs"][number],
  plan: CargoProofCachePlan,
  seat: RunnerSeatRef,
  powers: Pick<WorldPowers, "files">,
): PendingTagWrite | undefined {
  const tagRel = `${entry.relativePath}/CACHEDIR.TAG`;
  const expectedTag = cargoCacheDirTag(plan.project, plan.seat, entry.slot);
  let existingTag: string | undefined;
  try {
    existingTag = powers.files.read("cache", tagRel);
  } catch (err) {
    failCargoCache(
      "CARGO_PROOF_CACHE_UNSAFE_PATH",
      seat,
      `path=${entry.absolutePath}/CACHEDIR.TAG`,
      `cannot verify cache directory tag: ${errorText(err)}`,
      `Inspect ${entry.absolutePath} and remove symlinks or unreadable tag entries before retrying.`,
    );
  }

  if (existingTag !== undefined) {
    if (existingTag === expectedTag) return undefined;
    failCargoCache(
      "CARGO_PROOF_CACHE_OWNERSHIP_MISMATCH",
      seat,
      `path=${entry.absolutePath}/CACHEDIR.TAG`,
      `existing CACHEDIR.TAG does not match Guild ownership for project ${plan.project} seat ${plan.seat} (${entry.slot}); refusing to retag`,
      `Move or remove the foreign directory at ${entry.absolutePath} outside Guild and retry.`,
    );
  }

  let existingEntry: string | undefined;
  try {
    existingEntry = powers.files.read("cache", entry.relativePath);
  } catch (err) {
    failCargoCache(
      "CARGO_PROOF_CACHE_UNOWNED_PATH",
      seat,
      `path=${entry.absolutePath}`,
      `existing directory or unsafe entry without a valid Guild CACHEDIR.TAG (${errorText(err)}); refusing to adopt or retag`,
      `Move or remove the pre-existing unowned path at ${entry.absolutePath} and retry on a clean reserved location.`,
    );
  }

  if (existingEntry !== undefined) {
    failCargoCache(
      "CARGO_PROOF_CACHE_UNOWNED_PATH",
      seat,
      `path=${entry.absolutePath}`,
      "existing file occupies the reserved Cargo cache directory path; refusing to overwrite",
      `Remove the conflicting file at ${entry.absolutePath} and retry.`,
    );
  }

  return { entry, tagRel, expectedTag };
}

function writePendingTag(
  pending: PendingTagWrite,
  seat: RunnerSeatRef,
  powers: Pick<WorldPowers, "files">,
): void {
  try {
    powers.files.write("cache", pending.tagRel, pending.expectedTag);
  } catch (err) {
    failCargoCache(
      "CARGO_PROOF_CACHE_WRITE_FAILED",
      seat,
      `path=${pending.entry.absolutePath}/CACHEDIR.TAG`,
      `failed to create reserved Cargo cache directory: ${errorText(err)}`,
      `Verify read-write files grant and filesystem permissions under ${pending.entry.absolutePath} before retrying.`,
    );
  }
}

/**
 * Validates every cache prefix via `powers.files.checkWritable` and checks ownership or absence
 * of every reserved directory before writing anything, then creates the parent `R` first and
 * writes missing `CACHEDIR.TAG` ownership markers without overwriting existing data.
 */
export function provisionCargoProofCache(
  plan: CargoProofCachePlan,
  seat: RunnerSeatRef,
  powers: Pick<WorldPowers, "files" | "roots">,
): void {
  const cacheRoot = powers.roots["cache"] ?? "roots/cache";
  checkWritablePrefix(undefined, cacheRoot, seat, powers);
  checkWritablePrefix(plan.project, `${cacheRoot}/${plan.project}`, seat, powers);
  for (const entry of plan.reservedDirs) {
    checkWritablePrefix(entry.relativePath, entry.absolutePath, seat, powers);
  }
  const pendingWrites: PendingTagWrite[] = [];
  for (const entry of plan.reservedDirs) {
    const pending = inspectTaggedDirectory(entry, plan, seat, powers);
    if (pending !== undefined) pendingWrites.push(pending);
  }
  for (const pending of pendingWrites) {
    writePendingTag(pending, seat, powers);
  }
}
