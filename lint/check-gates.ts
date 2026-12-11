import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TelarSpecV1 } from "telar/spec";
import type { StdTypedRef } from "telar/std";
import { testConfig } from "../modules/config/index.ts";
import {
  PROMOTED_GUILD_CHECKS,
  guildInstallation,
  type GatePromotion,
} from "../modules/protocols/index.ts";

export type GateBaselineEntry =
  | { readonly status: "advisory" }
  | { readonly status: "grandfathered" }
  | {
      readonly status: "promoted";
      readonly case: string;
      readonly decision: string;
      readonly evidence: readonly [StdTypedRef, ...StdTypedRef[]];
    };

export interface GateBaseline {
  readonly stdGating: readonly string[];
  readonly gates: Readonly<Record<string, GateBaselineEntry>>;
}

export interface GateFinding {
  readonly check: string;
  readonly message: string;
}

export interface CheckGatesOptions {
  readonly rootDir?: string;
  readonly baselinePath?: string;
  readonly baseline?: unknown;
  readonly specs?: readonly TelarSpecV1[];
  readonly promotedChecks?: Readonly<Record<string, GatePromotion>>;
  readonly protocolsLibDir?: string;
  readonly base?: string;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_BASELINE_REL = "lint/gate-baseline.json";
const DEFAULT_PROTOCOLS_LIB_REL = "modules/protocols/lib";
const CHECKS_HELPER_REL = "checks.ts";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const posix = (p: string): string => p.split(path.sep).join("/");
const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isStrs = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const isSortedUnique = (xs: readonly string[]): boolean =>
  xs.every((x, i) => i === 0 || cmp(xs[i - 1] ?? "", x) < 0);
const gitOut = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: "pipe" });
const tryOr = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};

function parseEvidence(v: unknown): readonly [StdTypedRef, ...StdTypedRef[]] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const refs: StdTypedRef[] = [];
  for (const item of v) {
    if (!isRec(item)) return undefined;
    if (Object.keys(item).some((k) => k !== "kind" && k !== "id" && k !== "title"))
      return undefined;
    const { kind, id, title } = item;
    if (!isNonEmpty(kind) || !isNonEmpty(id) || !isNonEmpty(title)) return undefined;
    refs.push({ kind, id, title });
  }
  const [first, ...rest] = refs;
  return first === undefined ? undefined : [first, ...rest];
}

const sameEvidence = (a: readonly StdTypedRef[], b: readonly StdTypedRef[]): boolean =>
  a.length === b.length &&
  a.every((r, i) => b[i]?.kind === r.kind && b[i]?.id === r.id && b[i]?.title === r.title);

function parseBaseline(
  raw: unknown,
  label: string,
  fail: (check: string, message: string) => void,
): GateBaseline | undefined {
  if (!isRec(raw) || Object.keys(raw).some((k) => k !== "stdGating" && k !== "gates")) {
    fail("baseline", `${label} must be a JSON object with only "stdGating" and "gates".`);
    return undefined;
  }
  const { stdGating, gates: rawGates } = raw;
  if (!isStrs(stdGating) || !isRec(rawGates)) {
    fail("baseline", `${label} must declare string array "stdGating" and object "gates".`);
    return undefined;
  }
  let valid = true;
  if (!isSortedUnique(stdGating)) {
    fail("baseline", `${label} "stdGating" must be sorted without duplicates.`);
    valid = false;
  }
  if (!isSortedUnique(Object.keys(rawGates))) {
    fail("baseline", `${label} "gates" keys must be sorted.`);
    valid = false;
  }
  const stdSet = new Set(stdGating);
  const gates: Record<string, GateBaselineEntry> = {};
  for (const [id, entry] of Object.entries(rawGates)) {
    if (stdSet.has(id)) {
      fail(id, `${label} lists "${id}" in both "stdGating" and "gates".`);
      valid = false;
    }
    if (!isRec(entry)) {
      fail(id, `${label} gate entry must be an object with "status".`);
      valid = false;
      continue;
    }
    const status = entry["status"];
    if (status === "advisory" || status === "grandfathered") {
      if (Object.keys(entry).some((k) => k !== "status")) {
        fail(id, `${label} "${status}" entry has unknown keys.`);
        valid = false;
      } else gates[id] = { status };
    } else if (status === "promoted") {
      const hasExtra = Object.keys(entry).some(
        (k) => k !== "status" && k !== "case" && k !== "decision" && k !== "evidence",
      );
      const evidence = parseEvidence(entry["evidence"]);
      if (hasExtra || !isNonEmpty(entry["case"]) || !isNonEmpty(entry["decision"]) || !evidence) {
        fail(
          id,
          `${label} "promoted" entry must provide non-empty "case", "decision", and non-empty "evidence" typed refs.`,
        );
        valid = false;
      } else {
        gates[id] = {
          status: "promoted",
          case: entry["case"],
          decision: entry["decision"],
          evidence,
        };
      }
    } else {
      fail(id, `${label} entry has invalid status ${JSON.stringify(status)}.`);
      valid = false;
    }
  }
  return valid ? { stdGating, gates } : undefined;
}

function stripComments(source: string): string {
  let out = "";
  let quote: string | undefined;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (quote !== undefined) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 1;
      } else if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
    } else if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 1;
      out += " ";
    } else out += ch;
  }
  return out;
}

const IMPORT_SPEC_RE = /\b(?:import|export)\s+(?!type\b)([\s\S]*?)\s+from\s*["']telar\/spec["']/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']telar\/spec["']\s*\)/;

function listSourceFiles(dir: string): readonly string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  const walk = (cur: string): void => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const abs = path.join(cur, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (/\.(?:ts|mts|mjs|js)$/.test(entry.name)) results.push(abs);
    }
  };
  walk(dir);
  return results.toSorted(cmp);
}

function checkRawSpecCheckImports(
  protocolsLibDir: string,
  rootDir: string,
  fail: (check: string, message: string) => void,
): void {
  for (const abs of listSourceFiles(protocolsLibDir)) {
    if (posix(path.relative(protocolsLibDir, abs)) === CHECKS_HELPER_REL) continue;
    const rel = posix(path.relative(rootDir, abs));
    const code = stripComments(fs.readFileSync(abs, "utf8"));
    for (const match of code.matchAll(IMPORT_SPEC_RE)) {
      const clause = match[1] ?? "";
      const named = /\{([\s\S]*?)\}/.exec(clause);
      if (named !== null) {
        for (const item of (named[1] ?? "").split(",").map((s) => s.trim())) {
          if (item.length === 0 || /^type\s+/.test(item)) continue;
          if (item.split(/\s+as\s+/)[0]?.trim() === "check") {
            fail(
              rel,
              `Raw telar/spec check() import in ${rel}; route guild checks through guildCheck() in modules/protocols/lib/checks.ts (ADR 0116).`,
            );
          }
        }
      }
      const ns = /\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(clause)?.[1];
      if (ns !== undefined && new RegExp(`\\b${ns}\\s*\\.\\s*check\\b`).test(code)) {
        fail(
          rel,
          `Raw telar/spec namespace check() use via "${ns}.check" in ${rel}; route guild checks through guildCheck() in modules/protocols/lib/checks.ts (ADR 0116).`,
        );
      }
    }
    if (DYNAMIC_IMPORT_RE.test(code)) {
      fail(rel, `Dynamic import of "telar/spec" in ${rel} bypasses the single guildCheck() path.`);
    }
  }
}

function resolveBase(rootDir: string, options?: CheckGatesOptions): string | undefined {
  if (options?.base !== undefined) return options.base.length > 0 ? options.base : undefined;
  const envBase = process.env["GATE_BASE"];
  if (envBase !== undefined) return envBase.length > 0 ? envBase : undefined;
  const mergeBase = tryOr(() => gitOut(rootDir, ["merge-base", "origin/main", "HEAD"]).trim(), "");
  return mergeBase.length > 0 ? mergeBase : undefined;
}

function loadBaseBaseline(
  rootDir: string,
  baselineRel: string,
  base: string,
  fail: (check: string, message: string) => void,
): GateBaseline | undefined {
  const commit = tryOr(
    () => gitOut(rootDir, ["rev-parse", "--verify", `${base}^{commit}`]).trim(),
    "",
  );
  if (commit.length === 0) {
    fail("baseline", `Invalid GATE_BASE "${base}".`);
    return undefined;
  }
  const specPath = `${commit}:${baselineRel}`;
  const exists = tryOr(() => (gitOut(rootDir, ["cat-file", "-e", specPath]), true), false);
  if (!exists) return undefined;
  const baseRaw = tryOr<unknown>(() => JSON.parse(gitOut(rootDir, ["show", specPath])), undefined);
  return parseBaseline(baseRaw, `${base}:${baselineRel}`, fail);
}

function validateRegistryEntry(
  id: string,
  promo: GatePromotion,
  fail: (check: string, message: string) => void,
): boolean {
  if (promo.kind === "grandfathered") return true;
  if (
    promo.kind !== "promoted" ||
    !isNonEmpty(promo.case) ||
    !isNonEmpty(promo.decision) ||
    parseEvidence(promo.evidence) === undefined
  ) {
    fail(
      id,
      `PROMOTED_GUILD_CHECKS["${id}"] must carry non-empty case, decision, and non-empty typed evidence refs.`,
    );
    return false;
  }
  return true;
}

export function checkGates(options?: CheckGatesOptions): readonly GateFinding[] {
  const rootDir = path.resolve(options?.rootDir ?? ROOT);
  const findings: GateFinding[] = [];
  const fail = (check: string, message: string): void => {
    findings.push({ check, message });
  };

  checkRawSpecCheckImports(
    path.resolve(rootDir, options?.protocolsLibDir ?? DEFAULT_PROTOCOLS_LIB_REL),
    rootDir,
    fail,
  );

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
    const baseStdSet = new Set(baseBaseline.stdGating);
    for (const id of baseline.stdGating) {
      if (!baseStdSet.has(id)) {
        fail(
          id,
          `Cannot add "${id}" to "stdGating" against ${base}; new guild checks must start advisory.`,
        );
      }
    }
    for (const [id, entry] of Object.entries(baseline.gates)) {
      const prev = baseBaseline.gates[id];
      if (entry.status === "grandfathered" && prev?.status !== "grandfathered") {
        fail(
          id,
          `Cannot add "${id}" as "grandfathered" against ${base}; grandfathered gates may only shrink.`,
        );
      } else if (entry.status === "promoted" && prev === undefined) {
        fail(
          id,
          `New check "${id}" cannot start gating ("promoted") against ${base}; land it as "advisory" first and promote after real passes.`,
        );
      }
    }
  }

  const specs = options?.specs ?? [
    guildInstallation(testConfig()),
    guildInstallation(testConfig({ federation: true })),
  ];
  const promotedChecks = options?.promotedChecks ?? PROMOTED_GUILD_CHECKS;
  const compiled = new Map<string, boolean>();
  for (const spec of specs) {
    for (const [id, decl] of Object.entries(spec.checks)) {
      const isAdv = decl.advisory === true;
      const prev = compiled.get(id);
      if (prev !== undefined && prev !== isAdv)
        fail(id, `Compiled specs disagree on whether "${id}" is advisory.`);
      compiled.set(id, isAdv);
    }
  }

  const stdSet = new Set(baseline.stdGating);
  for (const id of [...compiled.keys()].toSorted(cmp)) {
    const isAdvisory = compiled.get(id) === true;
    const gateEntry = baseline.gates[id];
    const promo = Object.hasOwn(promotedChecks, id) ? promotedChecks[id] : undefined;
    if (stdSet.has(id)) {
      if (isAdvisory) fail(id, `stdGating check "${id}" compiled as advisory; move it to "gates".`);
      if (promo !== undefined)
        fail(id, `stdGating check "${id}" must not appear in PROMOTED_GUILD_CHECKS.`);
      continue;
    }
    if (gateEntry === undefined) {
      fail(
        id,
        `Compiled check "${id}" is missing from ${baselineRel}; add it under "gates" (new checks start as "advisory").`,
      );
      continue;
    }
    if (gateEntry.status === "advisory") {
      if (!isAdvisory)
        fail(
          id,
          `Check "${id}" is listed as "advisory" in ${baselineRel} but compiled as gating (advisory !== true).`,
        );
      if (promo !== undefined)
        fail(
          id,
          `Check "${id}" is listed as "advisory" in ${baselineRel} but also present in PROMOTED_GUILD_CHECKS.`,
        );
    } else if (gateEntry.status === "grandfathered") {
      if (isAdvisory)
        fail(id, `Check "${id}" is "grandfathered" in ${baselineRel} but compiled as advisory.`);
      if (promo?.kind !== "grandfathered")
        fail(
          id,
          `Check "${id}" is "grandfathered" in ${baselineRel} but PROMOTED_GUILD_CHECKS does not mark it grandfathered.`,
        );
    } else {
      if (isAdvisory)
        fail(id, `Check "${id}" is "promoted" in ${baselineRel} but compiled as advisory.`);
      if (promo?.kind !== "promoted") {
        fail(
          id,
          `Check "${id}" is "promoted" in ${baselineRel} but PROMOTED_GUILD_CHECKS does not have a matching promoted entry.`,
        );
      } else if (
        validateRegistryEntry(id, promo, fail) &&
        (promo.case !== gateEntry.case ||
          promo.decision !== gateEntry.decision ||
          !sameEvidence(promo.evidence, gateEntry.evidence))
      ) {
        fail(
          id,
          `Check "${id}" promotion metadata in ${baselineRel} does not match PROMOTED_GUILD_CHECKS.`,
        );
      }
    }
  }

  for (const id of baseline.stdGating) {
    if (!compiled.has(id))
      fail(id, `Stale stdGating check "${id}" in ${baselineRel} does not exist in compiled specs.`);
  }
  for (const id of Object.keys(baseline.gates).toSorted(cmp)) {
    if (!compiled.has(id))
      fail(id, `Stale gate "${id}" in ${baselineRel} does not exist in compiled specs.`);
  }
  for (const id of Object.keys(promotedChecks).toSorted(cmp)) {
    const promo = promotedChecks[id];
    if (promo !== undefined) validateRegistryEntry(id, promo, fail);
    if (!compiled.has(id))
      fail(id, `Stale entry "${id}" in PROMOTED_GUILD_CHECKS does not exist in compiled specs.`);
    else if (!Object.hasOwn(baseline.gates, id) && !stdSet.has(id)) {
      fail(id, `PROMOTED_GUILD_CHECKS["${id}"] is missing from ${baselineRel}.`);
    }
  }
  return findings;
}

const mainArg = process.argv[1];
if (mainArg !== undefined && path.resolve(mainArg) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== "--check") {
    process.stderr.write("Usage: node lint/check-gates.ts --check\n");
    process.exitCode = 2;
  } else {
    const findings = checkGates({ rootDir: ROOT });
    for (const f of findings) process.stderr.write(`gates[${f.check}]: ${f.message}\n`);
    if (findings.length > 0) process.exitCode = 1;
    else process.stdout.write("check-gates: ok\n");
  }
}
