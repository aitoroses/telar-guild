import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const DEFAULT_ROOT = path.resolve(import.meta.dirname, "../../..");
const COMMIT_RE = /^[0-9a-f]{40}$/;
const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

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
export type SchemaValidationIssue = { readonly path: string; readonly message: string };
export class SchemaValidationError extends Error {
  override readonly name: string = "SchemaValidationError";
  readonly issues: readonly SchemaValidationIssue[];
  constructor(issues: readonly SchemaValidationIssue[]) {
    super(issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; "));
    this.issues = issues;
  }
}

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

export function isIsoUtcTimestamp(value: string): boolean {
  const m = ISO_UTC_RE.exec(value);
  if (!m) return false;
  const n = (i: number): number => Number(m[i]);
  const [y, mo, d] = [n(1), n(2), n(3)];
  if (mo < 1 || mo > 12 || n(4) > 23 || n(5) > 59 || n(6) > 59) return false;
  const feb = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return d >= 1 && d <= ([31, feb, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] ?? 0);
}

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => {
  const p: unknown = Predicate.isObject(v) && !Array.isArray(v) ? Object.getPrototypeOf(v) : 0;
  return p === Object.prototype || p === null;
};
const join = (b: string, s: string): string => (b ? `${b}.${s}` : s);
const own = (r: Rec, k: string): unknown => (Object.hasOwn(r, k) ? r[k] : undefined);
const num = (sc: Rec, k: string): number | undefined =>
  typeof sc[k] === "number" ? sc[k] : undefined;

function eq(a: unknown, b: unknown): boolean {
  if (Object.is(a, b) || (a === 0 && b === 0)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => eq(x, b[i]));
  }
  if (!isRec(a) || !isRec(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && eq(a[k], b[k]));
}

type Ctx = { readonly dir: string; readonly doc: Rec; readonly docs: Map<string, Rec> };
let defaultCache: { readonly dir: string; readonly docs: Map<string, Rec> } | undefined;

function loadDoc(dir: string, file: string, docs: Map<string, Rec>): Rec {
  const hit = docs.get(file);
  if (hit) return hit;
  const parsed: unknown = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
  if (!isRec(parsed)) throw new TelarBinError("MISSING_DESIGN", `Invalid schema ${file}`);
  docs.set(file, parsed);
  return parsed;
}

function refTarget(ctx: Ctx, ref: string): { readonly ctx: Ctx; readonly target: Rec } | undefined {
  if (ref.startsWith("#/$defs/")) {
    const t = isRec(ctx.doc["$defs"]) ? own(ctx.doc["$defs"], ref.slice(8)) : undefined;
    return isRec(t) ? { ctx, target: t } : undefined;
  }
  if (!ref.startsWith("./")) return undefined;
  const ext = loadDoc(ctx.dir, ref.slice(2), ctx.docs);
  return { ctx: { ...ctx, doc: ext }, target: ext };
}

const matchType = (ty: string, v: unknown): boolean =>
  ty === "object"
    ? isRec(v)
    : ty === "array"
      ? Array.isArray(v)
      : ty === "null"
        ? v === null
        : ty === "integer"
          ? typeof v === "number" && Number.isSafeInteger(v)
          : ty === "number"
            ? typeof v === "number" && Number.isFinite(v)
            : typeof v === ty;

function scoreBranch(ctx: Ctx, b: unknown, obj: Rec): number {
  if (!isRec(b)) return 0;
  if (typeof b["$ref"] === "string") {
    const r = refTarget(ctx, b["$ref"]);
    return r ? scoreBranch(r.ctx, r.target, obj) : 0;
  }
  const props = isRec(b["properties"]) ? Object.entries(b["properties"]) : [];
  const s = props.filter(
    ([k, p]) =>
      isRec(p) && Object.hasOwn(p, "const") && Object.hasOwn(obj, k) && eq(obj[k], p["const"]),
  ).length;
  const sub = Array.isArray(b["oneOf"]) ? b["oneOf"] : [];
  return s + Math.max(0, ...sub.map((x) => scoreBranch(ctx, x, obj)));
}

function checkNode(
  ctx: Ctx,
  sc: unknown,
  val: unknown,
  at: string,
  out: SchemaValidationIssue[],
): void {
  if (!isRec(sc)) return;
  const add = (p: string, message: string): void => void out.push({ path: p, message });
  const ref = sc["$ref"];
  if (typeof ref === "string") {
    const r = refTarget(ctx, ref);
    if (!r) return add(at, `unresolved $ref ${ref}`);
    checkNode(r.ctx, r.target, val, at, out);
    if (ref === "#/$defs/isoTimestamp" && typeof val === "string" && !isIsoUtcTimestamp(val)) {
      add(at, "invalid UTC ISO-8601 timestamp");
    }
    return;
  }
  if (Object.hasOwn(sc, "const") && !eq(val, sc["const"])) return add(at, "const mismatch");
  if (Array.isArray(sc["enum"]) && !sc["enum"].some((e) => eq(e, val)))
    return add(at, "invalid enum");
  const rawTy = sc["type"];
  const tys = Array.isArray(rawTy) ? rawTy : typeof rawTy === "string" ? [rawTy] : [];
  if (tys.length > 0 && !tys.some((n) => typeof n === "string" && matchType(n, val))) {
    return add(at, `expected ${tys.join("|")}`);
  }
  if (typeof val === "string") {
    if (!val.isWellFormed()) add(at, "lone surrogate");
    const ml = num(sc, "minLength");
    if (ml !== undefined && Array.from(val).length < ml) add(at, `minLength ${ml}`);
    if (typeof sc["pattern"] === "string" && !new RegExp(sc["pattern"]).test(val))
      add(at, "pattern");
  } else if (typeof val === "number") {
    const bad =
      val < (num(sc, "minimum") ?? Number.NEGATIVE_INFINITY) ||
      val <= (num(sc, "exclusiveMinimum") ?? Number.NEGATIVE_INFINITY) ||
      val > (num(sc, "maximum") ?? Number.POSITIVE_INFINITY) ||
      val >= (num(sc, "exclusiveMaximum") ?? Number.POSITIVE_INFINITY);
    if (bad) add(at, "number out of bounds");
  } else if (Array.isArray(val)) {
    const mi = num(sc, "minItems");
    if (mi !== undefined && val.length < mi) add(at, `minItems ${mi}`);
    for (let i = 0; i < val.length; i += 1) {
      if (!Object.hasOwn(val, i) || val[i] === undefined) {
        add(`${at}[${i}]`, "sparse element");
        continue;
      }
      if (sc["uniqueItems"] === true && val.slice(0, i).some((p) => eq(p, val[i]))) {
        add(`${at}[${i}]`, "duplicate array item");
      }
      if (sc["items"] !== undefined) checkNode(ctx, sc["items"], val[i], `${at}[${i}]`, out);
    }
  } else if (isRec(val)) {
    const entries = Object.entries(val).filter(([, v]) => v !== undefined);
    const keys = new Set(entries.map(([k]) => k));
    const mp = num(sc, "minProperties");
    if (mp !== undefined && entries.length < mp) add(at, `minProperties ${mp}`);
    if (Array.isArray(sc["required"])) {
      for (const req of sc["required"]) {
        if (typeof req === "string" && !keys.has(req)) add(join(at, req), `missing ${req}`);
      }
    }
    const props = isRec(sc["properties"]) ? sc["properties"] : undefined;
    for (const [k, v] of entries) {
      const kp = join(at, k);
      if (!k.isWellFormed()) add(kp, "lone surrogate");
      if (sc["propertyNames"] !== undefined) checkNode(ctx, sc["propertyNames"], k, kp, out);
      if (props && Object.hasOwn(props, k)) checkNode(ctx, props[k], v, kp, out);
      else if (sc["additionalProperties"] === false) add(kp, `unknown field ${k}`);
      else if (isRec(sc["additionalProperties"]))
        checkNode(ctx, sc["additionalProperties"], v, kp, out);
    }
  }
  if (Array.isArray(sc["oneOf"])) {
    const res = sc["oneOf"].map((b) => {
      const errs: SchemaValidationIssue[] = [];
      checkNode(ctx, b, val, at, errs);
      return { errs, score: isRec(val) ? scoreBranch(ctx, b, val) : 0 };
    });
    const ok = res.filter((r) => r.errs.length === 0).length;
    if (ok === 1) return;
    if (ok > 1) return add(at, "matched multiple oneOf branches");
    const best = res.toSorted((a, b) => b.score - a.score || a.errs.length - b.errs.length)[0];
    if (best) out.push(...best.errs);
  }
}

function checkUnicodeScalars(val: unknown, at: string, out: SchemaValidationIssue[]): void {
  if (typeof val === "string") {
    if (!val.isWellFormed()) out.push({ path: at, message: "lone surrogate" });
    return;
  }
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i += 1) {
      if (Object.hasOwn(val, i)) checkUnicodeScalars(val[i], `${at}[${i}]`, out);
    }
    return;
  }
  if (isRec(val)) {
    for (const [k, v] of Object.entries(val)) {
      if (v === undefined) continue;
      const kp = join(at, k);
      if (!k.isWellFormed()) out.push({ path: kp, message: "lone surrogate" });
      checkUnicodeScalars(v, kp, out);
    }
  }
}

export function validateAgainstPublishedSchema(
  schemaFile: string,
  value: unknown,
  options?: ResolveTelarOptions,
): void {
  const cache = options
    ? { dir: resolvePinnedTelarDesignDir(options), docs: new Map<string, Rec>() }
    : (defaultCache ??= { dir: resolvePinnedTelarDesignDir(), docs: new Map<string, Rec>() });
  const root = loadDoc(cache.dir, schemaFile, cache.docs);
  const issues: SchemaValidationIssue[] = [];
  checkNode({ dir: cache.dir, doc: root, docs: cache.docs }, root, value, "", issues);
  if (issues.length === 0) checkUnicodeScalars(value, "", issues);
  if (issues.length > 0) throw new SchemaValidationError(issues);
}

export const validateSpecAgainstPublishedSchema = (
  spec: unknown,
  options?: ResolveTelarOptions,
): void => validateAgainstPublishedSchema("telar.spec.v1.schema.json", spec, options);
