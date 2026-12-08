import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AnyUpcaster, ProtocolDecl, TelarSpecV1, TypeSchema } from "telar/spec";
import { testConfig } from "../modules/config/index.ts";
import { GUILD_UPCASTERS, guildInstallation } from "../modules/protocols/index.ts";

export interface ProtocolDataBaselineEntry {
  readonly required: readonly string[];
  readonly upcasted: readonly string[];
}
export type ProtocolDataBaseline = Readonly<Record<string, ProtocolDataBaselineEntry>>;
export interface UpcasterFinding {
  readonly protocol: string;
  readonly message: string;
}
export interface CheckUpcastersOptions {
  readonly rootDir?: string;
  readonly baselinePath?: string;
  readonly baseline?: unknown;
  readonly specs?: readonly TelarSpecV1[];
  readonly upcasters?: readonly AnyUpcaster[];
  readonly base?: string;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_BASELINE_REL = "lint/protocol-data-baseline.json";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const posix = (p: string): string => p.split(path.sep).join("/");
const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStrs = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const isSortedUnique = (xs: readonly string[]): boolean =>
  xs.every((x, i) => i === 0 || cmp(xs[i - 1] ?? "", x) < 0);
const cloneJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
const gitOut = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: "pipe" });
const tryOr = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  if (!isRec(a) || !isRec(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]))
  );
}

function parseBaseline(
  raw: unknown,
  label: string,
  fail: (p: string, m: string) => void,
): ProtocolDataBaseline | undefined {
  if (!isRec(raw)) {
    fail("baseline", `${label} must be a JSON object mapping protocol names to entries.`);
    return undefined;
  }
  if (!isSortedUnique(Object.keys(raw))) fail("baseline", `${label} protocol keys must be sorted.`);
  const parsed: Record<string, ProtocolDataBaselineEntry> = {};
  let valid = true;
  for (const [protocol, entry] of Object.entries(raw)) {
    if (!isRec(entry)) {
      fail(protocol, `${label} entry must be an object with "required" and "upcasted" arrays.`);
      valid = false;
      continue;
    }
    const extra = Object.keys(entry).filter((k) => k !== "required" && k !== "upcasted");
    if (extra.length > 0) {
      fail(protocol, `${label} entry has unknown keys: ${extra.join(", ")}.`);
      valid = false;
    }
    const required = entry["required"];
    const upcasted = entry["upcasted"];
    if (!isStrs(required) || !isStrs(upcasted)) {
      fail(protocol, `${label} entry must declare string arrays "required" and "upcasted".`);
      valid = false;
      continue;
    }
    if (!isSortedUnique(required)) {
      fail(protocol, `${label} "required" fields must be sorted without duplicates.`);
      valid = false;
    }
    if (!isSortedUnique(upcasted)) {
      fail(protocol, `${label} "upcasted" fields must be sorted without duplicates.`);
      valid = false;
    }
    const reqSet = new Set(required);
    const overlap = upcasted.filter((f) => reqSet.has(f));
    if (overlap.length > 0) {
      fail(protocol, `${label} "required" and "upcasted" overlap: ${overlap.join(", ")}.`);
      valid = false;
    }
    parsed[protocol] = { required, upcasted };
  }
  return valid ? parsed : undefined;
}

function synthesizeValue(
  schema: TypeSchema,
  schemas: Readonly<Record<string, TypeSchema>>,
  nonEmpty = false,
  seen: ReadonlySet<string> = new Set(),
): unknown {
  switch (schema.kind) {
    case "string": {
      const raw =
        schema.brand === "CaseRef"
          ? nonEmpty
            ? "c-000002"
            : "c-000001"
          : nonEmpty
            ? "existing"
            : "seed";
      return schema.maxLength !== undefined && raw.length > schema.maxLength
        ? raw.slice(0, schema.maxLength)
        : raw;
    }
    case "number": {
      const isInt = schema.integer === true;
      const minB =
        schema.min !== undefined
          ? isInt
            ? Math.ceil(schema.min)
            : schema.min
          : schema.exclusiveMin !== undefined && isInt
            ? Math.floor(schema.exclusiveMin) + 1
            : undefined;
      const maxB =
        schema.max !== undefined
          ? isInt
            ? Math.floor(schema.max)
            : schema.max
          : schema.exclusiveMax !== undefined && isInt
            ? Math.ceil(schema.exclusiveMax) - 1
            : undefined;
      const ok = (n: number): boolean =>
        Number.isFinite(n) &&
        (!isInt || Number.isInteger(n)) &&
        (schema.min === undefined || n >= schema.min) &&
        (schema.max === undefined || n <= schema.max) &&
        (schema.exclusiveMin === undefined || n > schema.exclusiveMin) &&
        (schema.exclusiveMax === undefined || n < schema.exclusiveMax);
      const cands: number[] = [];
      if (minB !== undefined) cands.push(minB, minB + 1);
      if (maxB !== undefined) cands.push(maxB, maxB - 1);
      if (schema.exclusiveMin !== undefined && schema.exclusiveMax !== undefined) {
        cands.push((schema.exclusiveMin + schema.exclusiveMax) / 2);
      } else if (schema.exclusiveMin !== undefined) cands.push(schema.exclusiveMin + 1);
      else if (schema.exclusiveMax !== undefined) cands.push(schema.exclusiveMax - 1);
      cands.push(0, 1);
      const valid = cands.filter(ok);
      return nonEmpty ? (valid[1] ?? valid[0] ?? 0) : (valid[0] ?? 0);
    }
    case "boolean":
      return nonEmpty;
    case "literal":
      return schema.value;
    case "enum":
      return nonEmpty ? (schema.values.at(-1) ?? schema.values[0]) : schema.values[0];
    case "array":
      return nonEmpty || schema.nonEmpty === true
        ? [synthesizeValue(schema.item, schemas, nonEmpty, seen)]
        : [];
    case "struct": {
      const out: Record<string, unknown> = {};
      for (const [k, fd] of Object.entries(schema.fields)) {
        if (fd.optional !== true) out[k] = synthesizeValue(fd.schema, schemas, nonEmpty, seen);
      }
      return out;
    }
    case "union": {
      const entries = Object.entries(schema.variants);
      const chosen = nonEmpty ? (entries.at(-1) ?? entries[0]) : entries[0];
      if (chosen === undefined) return {};
      const body = synthesizeValue(chosen[1], schemas, nonEmpty, seen);
      return isRec(body) ? { ...body, [schema.tag]: chosen[0] } : { [schema.tag]: chosen[0] };
    }
    case "ref": {
      const target = seen.has(schema.schema) ? undefined : schemas[schema.schema];
      if (target === undefined) return {};
      const next = new Set(seen);
      next.add(schema.schema);
      return synthesizeValue(target, schemas, nonEmpty, next);
    }
    default: {
      const exhaustive: never = schema;
      return exhaustive;
    }
  }
}

const kindOf = (v: unknown): string =>
  v === null ? "null" : Array.isArray(v) ? "array" : typeof v;

function validateValue(
  value: unknown,
  schema: TypeSchema,
  schemas: Readonly<Record<string, TypeSchema>>,
  at: string,
  errors: string[],
): void {
  const loc = at.length === 0 ? "/" : at;
  switch (schema.kind) {
    case "string":
      if (typeof value !== "string") errors.push(`${loc}: expected string, got ${kindOf(value)}`);
      else {
        if (schema.nonEmpty === true && value.length === 0)
          errors.push(`${loc}: expected non-empty string`);
        if (schema.maxLength !== undefined && value.length > schema.maxLength)
          errors.push(
            `${loc}: length ${String(value.length)} > maxLength ${String(schema.maxLength)}`,
          );
      }
      return;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value))
        errors.push(`${loc}: expected finite number, got ${kindOf(value)}`);
      else {
        if (schema.integer === true && !Number.isInteger(value))
          errors.push(`${loc}: expected integer`);
        if (schema.min !== undefined && value < schema.min)
          errors.push(`${loc}: < min ${String(schema.min)}`);
        if (schema.max !== undefined && value > schema.max)
          errors.push(`${loc}: > max ${String(schema.max)}`);
        if (schema.exclusiveMin !== undefined && value <= schema.exclusiveMin)
          errors.push(`${loc}: <= exclusiveMin ${String(schema.exclusiveMin)}`);
        if (schema.exclusiveMax !== undefined && value >= schema.exclusiveMax)
          errors.push(`${loc}: >= exclusiveMax ${String(schema.exclusiveMax)}`);
      }
      return;
    case "boolean":
      if (typeof value !== "boolean") errors.push(`${loc}: expected boolean, got ${kindOf(value)}`);
      return;
    case "literal":
      if (value !== schema.value)
        errors.push(
          `${loc}: expected literal ${JSON.stringify(schema.value)}, got ${JSON.stringify(value)}`,
        );
      return;
    case "enum":
      if (typeof value !== "string" || !schema.values.includes(value))
        errors.push(
          `${loc}: expected one of [${schema.values.join(", ")}], got ${JSON.stringify(value)}`,
        );
      return;
    case "array":
      if (!Array.isArray(value)) errors.push(`${loc}: expected array, got ${kindOf(value)}`);
      else {
        if (schema.nonEmpty === true && value.length === 0)
          errors.push(`${loc}: expected non-empty array`);
        for (const [i, item] of value.entries())
          validateValue(item, schema.item, schemas, `${at}[${String(i)}]`, errors);
      }
      return;
    case "struct":
      if (!isRec(value)) {
        errors.push(`${loc}: expected object, got ${kindOf(value)}`);
        return;
      }
      for (const k of Object.keys(value)) {
        if (!Object.hasOwn(schema.fields, k)) errors.push(`${at}/${k}: unknown field`);
      }
      for (const [k, fd] of Object.entries(schema.fields)) {
        const present = Object.hasOwn(value, k) && value[k] !== undefined;
        if (!present) {
          if (fd.optional !== true) errors.push(`${at}/${k}: missing required field`);
        } else {
          validateValue(value[k], fd.schema, schemas, `${at}/${k}`, errors);
        }
      }
      return;
    case "union": {
      if (!isRec(value)) {
        errors.push(`${loc}: expected tagged object, got ${kindOf(value)}`);
        return;
      }
      const tag = value[schema.tag];
      const variant = typeof tag === "string" ? schema.variants[tag] : undefined;
      if (typeof tag !== "string" || variant === undefined) {
        errors.push(`${at}/${schema.tag}: invalid union tag ${JSON.stringify(tag)}`);
        return;
      }
      const rest: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) if (k !== schema.tag) rest[k] = v;
      validateValue(rest, variant, schemas, at, errors);
      return;
    }
    case "ref": {
      const target = schemas[schema.schema];
      if (target === undefined) errors.push(`${loc}: unresolved schema ref "${schema.schema}"`);
      else validateValue(value, target, schemas, at, errors);
      return;
    }
    default: {
      const exhaustive: never = schema;
      return exhaustive;
    }
  }
}

interface CompiledVariant {
  readonly spec: TelarSpecV1;
  readonly decl: ProtocolDecl;
  readonly dataSchema: Extract<TypeSchema, { readonly kind: "struct" }>;
}

interface CompiledInfo {
  readonly requiredFields: Set<string>;
  readonly variants: CompiledVariant[];
}

function collectCompiledProtocols(
  specs: readonly TelarSpecV1[],
  fail: (p: string, m: string) => void,
): ReadonlyMap<string, CompiledInfo> {
  const protocols = new Map<string, CompiledInfo>();
  for (const spec of specs) {
    for (const [name, decl] of Object.entries(spec.protocols)) {
      const schema = spec.schemas[decl.data];
      if (schema === undefined || schema.kind !== "struct") {
        fail(name, `Compiled data schema "${decl.data}" is missing or not a struct.`);
        continue;
      }
      let info = protocols.get(name);
      if (info === undefined) {
        info = { requiredFields: new Set<string>(), variants: [] };
        protocols.set(name, info);
      }
      for (const [fieldName, fd] of Object.entries(schema.fields)) {
        if (fd.optional !== true) info.requiredFields.add(fieldName);
      }
      info.variants.push({ spec, decl, dataSchema: schema });
    }
  }
  return protocols;
}

function resolveBase(rootDir: string, options?: CheckUpcastersOptions): string | undefined {
  if (options?.base !== undefined) return options.base.length > 0 ? options.base : undefined;
  const envBase = process.env["UPCASTER_BASE"];
  if (envBase !== undefined) return envBase.length > 0 ? envBase : undefined;
  const mergeBase = tryOr(() => gitOut(rootDir, ["merge-base", "origin/main", "HEAD"]).trim(), "");
  return mergeBase.length > 0 ? mergeBase : undefined;
}

function loadBaseBaseline(
  rootDir: string,
  baselineRel: string,
  base: string,
  fail: (p: string, m: string) => void,
): ProtocolDataBaseline | undefined {
  const commit = tryOr(
    () => gitOut(rootDir, ["rev-parse", "--verify", `${base}^{commit}`]).trim(),
    "",
  );
  if (commit.length === 0) {
    fail("baseline", `Invalid UPCASTER_BASE "${base}".`);
    return undefined;
  }
  const specPath = `${commit}:${baselineRel}`;
  const exists = tryOr(() => {
    gitOut(rootDir, ["cat-file", "-e", specPath]);
    return true;
  }, false);
  if (!exists) return undefined;
  const baseRaw = tryOr<unknown>(() => JSON.parse(gitOut(rootDir, ["show", specPath])), undefined);
  return parseBaseline(baseRaw, `${base}:${baselineRel}`, fail);
}

function runSeedCase(
  protocol: string,
  declaredId: string,
  upcaster: AnyUpcaster,
  variant: CompiledVariant,
  upcastedFields: readonly string[],
  seedLabel: string,
  seed: Record<string, unknown>,
  fail: (p: string, m: string) => void,
): void {
  const snapshot = cloneJson(seed);
  const ctx = (data: Readonly<Record<string, unknown>>) => ({
    case: "c-000001",
    protocol,
    state: variant.decl.start,
    from: "v0",
    to: "v1",
    data,
    facts: [],
  });

  let firstData: Readonly<Record<string, unknown>>;
  try {
    firstData = upcaster.upcast(ctx(seed)).data;
  } catch (err: unknown) {
    fail(
      protocol,
      `Upcaster "${declaredId}" threw on ${seedLabel}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  if (!deepEqual(seed, snapshot)) {
    fail(
      protocol,
      `Upcaster "${declaredId}" mutated its input seed data in place on ${seedLabel}.`,
    );
  }
  for (const f of upcastedFields) {
    if (!Object.hasOwn(firstData, f) || firstData[f] === undefined) {
      fail(
        protocol,
        `Upcaster "${declaredId}" left upcasted field "${f}" undefined on ${seedLabel}.`,
      );
    }
  }
  const schemaErrors: string[] = [];
  validateValue(firstData, variant.dataSchema, variant.spec.schemas, "", schemaErrors);
  if (schemaErrors.length > 0) {
    fail(
      protocol,
      `Upcaster "${declaredId}" produced schema-invalid data on ${seedLabel}: ${schemaErrors.join("; ")}`,
    );
  }
  if (isRec(snapshot)) {
    for (const [k, expected] of Object.entries(snapshot)) {
      if (!Object.hasOwn(firstData, k) || !deepEqual(firstData[k], expected)) {
        fail(
          protocol,
          `Upcaster "${declaredId}" mutated pre-existing field "${k}" on ${seedLabel}.`,
        );
      }
    }
  }
  const firstSnapshot = cloneJson(firstData);
  try {
    const second = upcaster.upcast(ctx(firstData));
    if (!deepEqual(second.data, firstSnapshot)) {
      fail(protocol, `Upcaster "${declaredId}" is not idempotent on ${seedLabel}.`);
    }
  } catch (err: unknown) {
    fail(
      protocol,
      `Upcaster "${declaredId}" threw on idempotence pass for ${seedLabel}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function buildSeed(
  variant: CompiledVariant,
  requiredFields: readonly string[],
  presentUpcasted: readonly string[],
  includeOptional = false,
): Record<string, unknown> {
  const seed: Record<string, unknown> = {};
  for (const f of requiredFields) {
    const fd = variant.dataSchema.fields[f];
    if (fd !== undefined) seed[f] = synthesizeValue(fd.schema, variant.spec.schemas, false);
  }
  for (const f of presentUpcasted) {
    const fd = variant.dataSchema.fields[f];
    if (fd !== undefined) seed[f] = synthesizeValue(fd.schema, variant.spec.schemas, true);
  }
  if (includeOptional) {
    for (const [f, fd] of Object.entries(variant.dataSchema.fields)) {
      if (fd.optional === true) seed[f] = synthesizeValue(fd.schema, variant.spec.schemas, true);
    }
  }
  return seed;
}

function checkProtocolUpcaster(
  protocol: string,
  info: CompiledInfo,
  entry: ProtocolDataBaselineEntry,
  baseEntry: ProtocolDataBaselineEntry | undefined,
  upcasterById: ReadonlyMap<string, AnyUpcaster>,
  fail: (p: string, m: string) => void,
): void {
  for (const v of info.variants) {
    if (v.decl.upcaster !== undefined && !upcasterById.has(v.decl.upcaster)) {
      fail(protocol, `Protocol "${protocol}" declares unregistered upcaster "${v.decl.upcaster}".`);
    }
  }
  if (entry.upcasted.length === 0) return;
  if (info.variants.some((v) => v.decl.upcaster === undefined)) {
    fail(
      protocol,
      `Protocol "${protocol}" has upcasted fields (${entry.upcasted.join(", ")}) but declares no upcaster.`,
    );
    return;
  }

  for (const variant of info.variants) {
    const declaredId = variant.decl.upcaster;
    const upcaster = declaredId === undefined ? undefined : upcasterById.get(declaredId);
    if (declaredId === undefined || upcaster === undefined) continue;

    runSeedCase(
      protocol,
      declaredId,
      upcaster,
      variant,
      entry.upcasted,
      "baseline seed",
      buildSeed(variant, entry.required, []),
      fail,
    );
    runSeedCase(
      protocol,
      declaredId,
      upcaster,
      variant,
      entry.upcasted,
      "already-upcasted preservation seed",
      buildSeed(variant, entry.required, entry.upcasted),
      fail,
    );
    const hasOptional = Object.values(variant.dataSchema.fields).some((fd) => fd.optional === true);
    if (hasOptional) {
      runSeedCase(
        protocol,
        declaredId,
        upcaster,
        variant,
        entry.upcasted,
        "baseline seed with optional fields",
        buildSeed(variant, entry.required, [], true),
        fail,
      );
      runSeedCase(
        protocol,
        declaredId,
        upcaster,
        variant,
        entry.upcasted,
        "already-upcasted seed with optional fields",
        buildSeed(variant, entry.required, entry.upcasted, true),
        fail,
      );
    }

    if (entry.upcasted.length > 1) {
      for (const absent of entry.upcasted) {
        const others = entry.upcasted.filter((f) => f !== absent);
        runSeedCase(
          protocol,
          declaredId,
          upcaster,
          variant,
          entry.upcasted,
          `incremental seed (omitting "${absent}")`,
          buildSeed(variant, entry.required, others),
          fail,
        );
      }
    }
    if (baseEntry !== undefined && baseEntry.upcasted.length > 0) {
      const currentUpcasted = new Set(entry.upcasted);
      const priorUpcasted = baseEntry.upcasted.filter((f) => currentUpcasted.has(f));
      if (priorUpcasted.length > 0 && priorUpcasted.length < entry.upcasted.length) {
        runSeedCase(
          protocol,
          declaredId,
          upcaster,
          variant,
          entry.upcasted,
          "base-shaped migration seed",
          buildSeed(variant, entry.required, priorUpcasted),
          fail,
        );
      }
    }
  }
}

export function checkUpcasters(options?: CheckUpcastersOptions): readonly UpcasterFinding[] {
  const rootDir = path.resolve(options?.rootDir ?? ROOT);
  const findings: UpcasterFinding[] = [];
  const fail = (protocol: string, message: string): void => {
    findings.push({ protocol, message });
  };

  const baselineFile = path.resolve(rootDir, options?.baselinePath ?? DEFAULT_BASELINE_REL);
  const baselineRel = posix(path.relative(rootDir, baselineFile));
  const rawBaseline: unknown =
    options?.baseline !== undefined
      ? options.baseline
      : tryOr<unknown>(() => JSON.parse(fs.readFileSync(baselineFile, "utf8")), undefined);
  if (rawBaseline === undefined) {
    fail("baseline", `Missing or unreadable baseline file "${baselineRel}".`);
    return findings;
  }
  const baseline = parseBaseline(rawBaseline, baselineRel, fail);
  if (baseline === undefined) return findings;

  const base = resolveBase(rootDir, options);
  const baseBaseline =
    base !== undefined ? loadBaseBaseline(rootDir, baselineRel, base, fail) : undefined;
  if (base !== undefined && baseBaseline !== undefined) {
    for (const [protocol, baseEntry] of Object.entries(baseBaseline)) {
      const currentEntry = baseline[protocol];
      if (currentEntry === undefined) continue;
      const baseRequired = new Set(baseEntry.required);
      for (const field of currentEntry.required) {
        if (!baseRequired.has(field)) {
          fail(
            protocol,
            `Cannot add "${field}" to "required" on existing protocol "${protocol}" (monotonic against ${base}); move it to "upcasted" and populate it in a registered upcaster, or make the field optional.`,
          );
        }
      }
    }
  }

  const specs = options?.specs ?? [
    guildInstallation(testConfig()),
    guildInstallation(testConfig({ federation: true })),
  ];
  const upcasterById = new Map<string, AnyUpcaster>();
  for (const u of options?.upcasters ?? GUILD_UPCASTERS) {
    if (upcasterById.has(u.id)) fail("upcasters", `Duplicate registered upcaster id "${u.id}".`);
    upcasterById.set(u.id, u);
  }

  const compiled = collectCompiledProtocols(specs, fail);
  for (const protocol of [...compiled.keys()].toSorted(cmp)) {
    const info = compiled.get(protocol);
    if (info === undefined) continue;
    const entry = baseline[protocol];
    if (entry === undefined) {
      fail(
        protocol,
        `Protocol "${protocol}" is missing from ${baselineRel}; add its required and upcasted fields.`,
      );
      for (const v of info.variants) {
        if (v.decl.upcaster !== undefined && !upcasterById.has(v.decl.upcaster)) {
          fail(
            protocol,
            `Protocol "${protocol}" declares unregistered upcaster "${v.decl.upcaster}".`,
          );
        }
      }
      continue;
    }

    const listed = new Set([...entry.required, ...entry.upcasted]);
    for (const f of [...info.requiredFields].toSorted(cmp)) {
      if (!listed.has(f)) {
        fail(
          protocol,
          `Unlisted required data field "${f}" on protocol "${protocol}" (engine defaults do not exempt open cases). Add it to "upcasted" in ${baselineRel} and declare an upcaster that fills it, or make the field optional.`,
        );
      }
    }
    for (const f of [...listed].toSorted(cmp)) {
      if (!info.requiredFields.has(f)) {
        fail(
          protocol,
          `Stale field "${f}" in ${baselineRel} is no longer a required data field on protocol "${protocol}"; remove it.`,
        );
      }
    }
    checkProtocolUpcaster(protocol, info, entry, baseBaseline?.[protocol], upcasterById, fail);
  }

  for (const protocol of Object.keys(baseline).toSorted(cmp)) {
    if (!compiled.has(protocol)) {
      fail(
        protocol,
        `Stale protocol "${protocol}" in ${baselineRel} does not exist in compiled specs; remove it.`,
      );
    }
  }
  return findings;
}

const mainArg = process.argv[1];
if (mainArg !== undefined && path.resolve(mainArg) === fileURLToPath(import.meta.url)) {
  const mode = process.argv.length === 3 ? process.argv[2] : undefined;
  if (mode !== "--check") {
    process.stderr.write("Usage: node lint/check-upcasters.ts --check\n");
    process.exitCode = 2;
  } else {
    const findings = checkUpcasters({ rootDir: ROOT });
    for (const f of findings) process.stderr.write(`upcasters[${f.protocol}]: ${f.message}\n`);
    if (findings.length > 0) process.exitCode = 1;
    else process.stdout.write("check-upcasters: ok\n");
  }
}
