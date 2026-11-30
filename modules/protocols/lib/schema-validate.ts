import { readFileSync } from "node:fs";
import path from "node:path";
import * as Predicate from "effect/Predicate";
import {
  TelarBinError,
  resolvePinnedTelarDesignDir,
  type ResolveTelarOptions,
} from "../../primitives/index.ts";

import type { TelarSpecV1 } from "./types.ts";

const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

export type SchemaValidationIssue = { readonly path: string; readonly message: string };
export class SchemaValidationError extends Error {
  override readonly name: string = "SchemaValidationError";
  readonly issues: readonly SchemaValidationIssue[];
  constructor(issues: readonly SchemaValidationIssue[]) {
    super(issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join("; "));
    this.issues = issues;
  }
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
type SchemaCache = { readonly dir: string; readonly docs: Map<string, Rec> };
const cacheByRepoRoot = new Map<string, SchemaCache>();
const patternCache = new Map<string, RegExp>();

function compiledPattern(source: string): RegExp {
  let re = patternCache.get(source);
  if (re === undefined) {
    re = new RegExp(source);
    patternCache.set(source, re);
  }
  return re;
}

function getSchemaCache(options?: ResolveTelarOptions): SchemaCache {
  if (options?.pinPath !== undefined || options?.checkoutDir !== undefined) {
    return { dir: resolvePinnedTelarDesignDir(options), docs: new Map<string, Rec>() };
  }
  const key = options?.repoRoot !== undefined ? path.resolve(options.repoRoot) : "";
  const hit = cacheByRepoRoot.get(key);
  if (hit !== undefined) return hit;
  const fresh: SchemaCache = {
    dir: resolvePinnedTelarDesignDir(options),
    docs: new Map<string, Rec>(),
  };
  cacheByRepoRoot.set(key, fresh);
  return fresh;
}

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
    const ml = num(sc, "minLength");
    if (ml !== undefined && Array.from(val).length < ml) add(at, `minLength ${ml}`);
    if (typeof sc["pattern"] === "string" && !compiledPattern(sc["pattern"]).test(val))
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
    const mp = num(sc, "minProperties");
    let count = 0;
    if (Array.isArray(sc["required"])) {
      for (const req of sc["required"]) {
        if (typeof req === "string" && (!Object.hasOwn(val, req) || val[req] === undefined)) {
          add(join(at, req), `missing ${req}`);
        }
      }
    }
    const props = isRec(sc["properties"]) ? sc["properties"] : undefined;
    const propNames = sc["propertyNames"];
    const addlProps = sc["additionalProperties"];
    const addlPropsSchema = isRec(addlProps) ? addlProps : undefined;
    for (const k of Object.keys(val)) {
      const v = val[k];
      if (v === undefined) continue;
      count += 1;
      const kp = join(at, k);
      if (propNames !== undefined) checkNode(ctx, propNames, k, kp, out);
      if (props && Object.hasOwn(props, k)) checkNode(ctx, props[k], v, kp, out);
      else if (addlProps === false) add(kp, `unknown field ${k}`);
      else if (addlPropsSchema !== undefined) checkNode(ctx, addlPropsSchema, v, kp, out);
    }
    if (mp !== undefined && count < mp) add(at, `minProperties ${mp}`);
  }
  if (Array.isArray(sc["oneOf"])) {
    const branches = sc["oneOf"];
    let ok = 0;
    let firstErrs: SchemaValidationIssue[][] | undefined;
    for (const b of branches) {
      const errs: SchemaValidationIssue[] = [];
      checkNode(ctx, b, val, at, errs);
      if (errs.length === 0) {
        ok += 1;
        if (ok > 1) return add(at, "matched multiple oneOf branches");
      } else if (ok === 0) {
        firstErrs ??= [];
        firstErrs.push(errs);
      }
    }
    if (ok === 1) return;
    const isObj = isRec(val);
    let bestErrs: SchemaValidationIssue[] | undefined;
    let bestScore = -1;
    for (let i = 0; i < branches.length; i += 1) {
      const errs = firstErrs?.[i];
      if (errs === undefined) continue;
      const score = isObj ? scoreBranch(ctx, branches[i], val) : 0;
      if (
        bestErrs === undefined ||
        score > bestScore ||
        (score === bestScore && errs.length < bestErrs.length)
      ) {
        bestErrs = errs;
        bestScore = score;
      }
    }
    if (bestErrs !== undefined) out.push(...bestErrs);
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
  const cache = getSchemaCache(options);
  const root = loadDoc(cache.dir, schemaFile, cache.docs);
  const issues: SchemaValidationIssue[] = [];
  checkNode({ dir: cache.dir, doc: root, docs: cache.docs }, root, value, "", issues);
  if (issues.length === 0) checkUnicodeScalars(value, "", issues);
  if (issues.length > 0) throw new SchemaValidationError(issues);
}

export function validateSpecAgainstPublishedSchema(
  spec: unknown,
  options?: ResolveTelarOptions,
): asserts spec is TelarSpecV1 {
  validateAgainstPublishedSchema("telar.spec.v1.schema.json", spec, options);
}
