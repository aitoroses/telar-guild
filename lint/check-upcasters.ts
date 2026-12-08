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

const isRec = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function isSortedUnique(values: readonly string[]): boolean {
  for (let i = 1; i < values.length; i++) {
    const prev = values[i - 1];
    const curr = values[i];
    if (prev !== undefined && curr !== undefined && cmp(prev, curr) >= 0) return false;
  }
  return true;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  }
  if (!isRec(a) || !isRec(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]))
  );
}

function cloneJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

function gitOut(cwd: string, args: readonly string[]): string {
  return execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: "pipe" });
}

function tryOr<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function parseBaseline(
  raw: unknown,
  label: string,
  fail: (protocol: string, message: string) => void,
): ProtocolDataBaseline | undefined {
  if (!isRec(raw)) {
    fail("baseline", `${label} must be a JSON object mapping protocol names to entries.`);
    return undefined;
  }
  const keys = Object.keys(raw);
  if (!isSortedUnique(keys)) {
    fail("baseline", `${label} protocol keys must be sorted.`);
  }
  const parsed: Record<string, ProtocolDataBaselineEntry> = {};
  let valid = true;
  for (const [protocol, entry] of Object.entries(raw)) {
    if (!isRec(entry)) {
      fail(protocol, `${label} entry must be an object with "required" and "upcasted" arrays.`);
      valid = false;
      continue;
    }
    const extraKeys = Object.keys(entry).filter((k) => k !== "required" && k !== "upcasted");
    if (extraKeys.length > 0) {
      fail(protocol, `${label} entry has unknown keys: ${extraKeys.join(", ")}.`);
      valid = false;
    }
    const required = entry["required"];
    const upcasted = entry["upcasted"];
    if (!isStringArray(required) || !isStringArray(upcasted)) {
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
      fail(
        protocol,
        `${label} "required" and "upcasted" must be disjoint (overlap: ${overlap.join(", ")}).`,
      );
      valid = false;
    }
    parsed[protocol] = { required, upcasted };
  }
  return valid ? parsed : undefined;
}

function synthesizeValue(
  schema: TypeSchema,
  schemas: Readonly<Record<string, TypeSchema>>,
  seen: ReadonlySet<string> = new Set(),
): unknown {
  switch (schema.kind) {
    case "string":
      return "seed";
    case "number": {
      if (schema.min !== undefined) return schema.min;
      if (schema.exclusiveMin !== undefined) return schema.exclusiveMin + 1;
      return 0;
    }
    case "boolean":
      return false;
    case "literal":
      return schema.value;
    case "enum":
      return schema.values[0];
    case "array":
      return schema.nonEmpty === true ? [synthesizeValue(schema.item, schemas, seen)] : [];
    case "struct": {
      const out: Record<string, unknown> = {};
      for (const [key, fieldDecl] of Object.entries(schema.fields)) {
        if (fieldDecl.optional === true) continue;
        out[key] = synthesizeValue(fieldDecl.schema, schemas, seen);
      }
      return out;
    }
    case "union": {
      const first = Object.entries(schema.variants)[0];
      if (first === undefined) return {};
      const [tag, variantSchema] = first;
      const body = synthesizeValue(variantSchema, schemas, seen);
      return isRec(body) ? { ...body, [schema.tag]: tag } : { [schema.tag]: tag };
    }
    case "ref": {
      if (seen.has(schema.schema)) return {};
      const target = schemas[schema.schema];
      if (target === undefined) return {};
      const next = new Set(seen);
      next.add(schema.schema);
      return synthesizeValue(target, schemas, next);
    }
    default: {
      const exhaustive: never = schema;
      return exhaustive;
    }
  }
}

interface CompiledProtocolInfo {
  readonly requiredFields: Set<string>;
  readonly variants: {
    readonly spec: TelarSpecV1;
    readonly decl: ProtocolDecl;
    readonly fields: Readonly<
      Record<string, { readonly schema: TypeSchema; readonly optional?: true }>
    >;
  }[];
}

function collectCompiledProtocols(
  specs: readonly TelarSpecV1[],
  fail: (protocol: string, message: string) => void,
): ReadonlyMap<string, CompiledProtocolInfo> {
  const protocols = new Map<string, CompiledProtocolInfo>();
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
      for (const [fieldName, fieldDecl] of Object.entries(schema.fields)) {
        if (fieldDecl.optional !== true) {
          info.requiredFields.add(fieldName);
        }
      }
      info.variants.push({ spec, decl, fields: schema.fields });
    }
  }
  return protocols;
}

function checkMonotonicity(
  rootDir: string,
  baselineRel: string,
  base: string,
  current: ProtocolDataBaseline,
  fail: (protocol: string, message: string) => void,
): void {
  const commit = tryOr(
    () => gitOut(rootDir, ["rev-parse", "--verify", `${base}^{commit}`]).trim(),
    "",
  );
  if (commit.length === 0) {
    fail("baseline", `Invalid UPCASTER_BASE "${base}".`);
    return;
  }
  const specPath = `${commit}:${baselineRel}`;
  const existsInBase = tryOr(() => {
    gitOut(rootDir, ["cat-file", "-e", specPath]);
    return true;
  }, false);
  if (!existsInBase) return;

  const baseRaw = tryOr<unknown>(() => JSON.parse(gitOut(rootDir, ["show", specPath])), undefined);
  const baseBaseline = parseBaseline(baseRaw, `${base}:${baselineRel}`, fail);
  if (baseBaseline === undefined) return;

  for (const [protocol, baseEntry] of Object.entries(baseBaseline)) {
    const currentEntry = current[protocol];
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

function checkProtocolUpcaster(
  protocol: string,
  info: CompiledProtocolInfo,
  entry: ProtocolDataBaselineEntry,
  upcasterById: ReadonlyMap<string, AnyUpcaster>,
  fail: (protocol: string, message: string) => void,
): void {
  for (const variant of info.variants) {
    const declaredId = variant.decl.upcaster;
    if (declaredId !== undefined && !upcasterById.has(declaredId)) {
      fail(
        protocol,
        `Protocol "${protocol}" declares upcaster "${declaredId}", which is not registered in GUILD_UPCASTERS.`,
      );
    }
  }

  if (entry.upcasted.length === 0) return;

  const missingUpcaster = info.variants.some((v) => v.decl.upcaster === undefined);
  if (missingUpcaster) {
    fail(
      protocol,
      `Protocol "${protocol}" has upcasted fields (${entry.upcasted.join(", ")}) but declares no upcaster.`,
    );
    return;
  }

  const testedIds = new Set<string>();
  for (const variant of info.variants) {
    const declaredId = variant.decl.upcaster;
    if (declaredId === undefined || testedIds.has(declaredId)) continue;
    testedIds.add(declaredId);
    const upcaster = upcasterById.get(declaredId);
    if (upcaster === undefined) continue;

    const seed: Record<string, unknown> = {};
    for (const reqField of entry.required) {
      const fieldDecl = variant.fields[reqField];
      if (fieldDecl !== undefined) {
        seed[reqField] = synthesizeValue(fieldDecl.schema, variant.spec.schemas);
      }
    }
    const seedSnapshot = cloneJson(seed);

    let firstData: Readonly<Record<string, unknown>>;
    try {
      const first = upcaster.upcast({
        case: "c-000001",
        protocol,
        state: variant.decl.start,
        from: "v0",
        to: "v1",
        data: seed,
        facts: [],
      });
      firstData = first.data;
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      fail(
        protocol,
        `Upcaster "${declaredId}" for protocol "${protocol}" threw on baseline seed data: ${detail}`,
      );
      continue;
    }

    if (!deepEqual(seed, seedSnapshot)) {
      fail(
        protocol,
        `Upcaster "${declaredId}" for protocol "${protocol}" mutated its input seed data in place.`,
      );
    }

    for (const upcastedField of entry.upcasted) {
      if (!Object.hasOwn(firstData, upcastedField) || firstData[upcastedField] === undefined) {
        fail(
          protocol,
          `Upcaster "${declaredId}" for protocol "${protocol}" left upcasted field "${upcastedField}" undefined.`,
        );
      }
    }

    if (isRec(seedSnapshot)) {
      for (const [key, expectedValue] of Object.entries(seedSnapshot)) {
        if (!Object.hasOwn(firstData, key) || !deepEqual(firstData[key], expectedValue)) {
          fail(
            protocol,
            `Upcaster "${declaredId}" for protocol "${protocol}" mutated pre-existing field "${key}".`,
          );
        }
      }
    }

    const firstSnapshot = cloneJson(firstData);
    try {
      const second = upcaster.upcast({
        case: "c-000001",
        protocol,
        state: variant.decl.start,
        from: "v0",
        to: "v1",
        data: firstData,
        facts: [],
      });
      if (!deepEqual(second.data, firstSnapshot)) {
        fail(
          protocol,
          `Upcaster "${declaredId}" for protocol "${protocol}" is not idempotent on already-upcasted data.`,
        );
      }
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      fail(
        protocol,
        `Upcaster "${declaredId}" for protocol "${protocol}" threw on second (idempotence) pass: ${detail}`,
      );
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

  const specs = options?.specs ?? [
    guildInstallation(testConfig()),
    guildInstallation(testConfig({ federation: true })),
  ];
  const upcasters = options?.upcasters ?? GUILD_UPCASTERS;
  const upcasterById = new Map<string, AnyUpcaster>();
  for (const upcaster of upcasters) {
    if (upcasterById.has(upcaster.id)) {
      fail("upcasters", `Duplicate registered upcaster id "${upcaster.id}".`);
    }
    upcasterById.set(upcaster.id, upcaster);
  }

  const compiled = collectCompiledProtocols(specs, fail);
  const compiledNames = [...compiled.keys()].toSorted(cmp);

  for (const protocol of compiledNames) {
    const info = compiled.get(protocol);
    if (info === undefined) continue;
    const entry = baseline[protocol];
    if (entry === undefined) {
      fail(
        protocol,
        `Protocol "${protocol}" is missing from ${baselineRel}; add its required and upcasted fields.`,
      );
      for (const variant of info.variants) {
        const declaredId = variant.decl.upcaster;
        if (declaredId !== undefined && !upcasterById.has(declaredId)) {
          fail(
            protocol,
            `Protocol "${protocol}" declares upcaster "${declaredId}", which is not registered in GUILD_UPCASTERS.`,
          );
        }
      }
      continue;
    }

    const listed = new Set([...entry.required, ...entry.upcasted]);
    const actualRequired = [...info.requiredFields].toSorted(cmp);
    for (const field of actualRequired) {
      if (!listed.has(field)) {
        fail(
          protocol,
          `Unlisted required data field "${field}" on protocol "${protocol}" (engine defaults do not exempt open cases). Add it to "upcasted" in ${baselineRel} and declare an upcaster that fills it, or make the field optional.`,
        );
      }
    }
    for (const field of [...listed].toSorted(cmp)) {
      if (!info.requiredFields.has(field)) {
        fail(
          protocol,
          `Stale field "${field}" in ${baselineRel} is no longer a required data field on protocol "${protocol}"; remove it.`,
        );
      }
    }

    checkProtocolUpcaster(protocol, info, entry, upcasterById, fail);
  }

  for (const protocol of Object.keys(baseline).toSorted(cmp)) {
    if (!compiled.has(protocol)) {
      fail(
        protocol,
        `Stale protocol "${protocol}" in ${baselineRel} does not exist in compiled specs; remove it.`,
      );
    }
  }

  const base = options?.base ?? process.env["UPCASTER_BASE"];
  if (base !== undefined && base.length > 0) {
    checkMonotonicity(rootDir, baselineRel, base, baseline, fail);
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
    for (const f of findings) {
      process.stderr.write(`upcasters[${f.protocol}]: ${f.message}\n`);
    }
    if (findings.length > 0) {
      process.exitCode = 1;
    } else {
      process.stdout.write("check-upcasters: ok\n");
    }
  }
}
