import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TelarSpecV1 } from "telar/spec";
import { testConfig } from "../modules/config/index.ts";
import {
  PROMOTED_GUILD_CHECKS,
  guildInstallation,
  type GatePromotion,
  type GatePromotionEvidenceRef,
} from "../modules/protocols/index.ts";

export type GateBaselineEntry =
  | { readonly status: "advisory" }
  | { readonly status: "grandfathered" }
  | {
      readonly status: "promoted";
      readonly case: string;
      readonly decision: string;
      readonly evidence: readonly [GatePromotionEvidenceRef, ...GatePromotionEvidenceRef[]];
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
const CASE_ID_RE = /^c-[0-9]+$/;
const DECISION_ID_RE = /^f-[0-9]+#[0-9]+$/;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const posix = (p: string): string => p.split(path.sep).join("/");
const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCaseId = (v: unknown): v is string => typeof v === "string" && CASE_ID_RE.test(v);
const isDecisionId = (v: unknown): v is string => typeof v === "string" && DECISION_ID_RE.test(v);
const isSortedUnique = (xs: readonly string[]): boolean =>
  xs.every((x, i) => i === 0 || cmp(xs[i - 1] ?? "", x) < 0);
const onlyKeys = (obj: Readonly<Record<string, unknown>>, allowed: readonly string[]): boolean =>
  Object.keys(obj).every((k) => allowed.includes(k));
const gitOut = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: "pipe" });
const tryOr = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};

function parseEvidence(
  v: unknown,
): readonly [GatePromotionEvidenceRef, ...GatePromotionEvidenceRef[]] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const refs: GatePromotionEvidenceRef[] = [];
  for (const item of v) {
    if (!isRec(item) || !onlyKeys(item, ["kind", "id", "title"])) return undefined;
    const { kind, id, title } = item;
    if (kind !== "case" || !isCaseId(id) || typeof title !== "string" || title.trim().length === 0)
      return undefined;
    refs.push({ kind: "case", id, title });
  }
  const [first, ...rest] = refs;
  return first === undefined ? undefined : [first, ...rest];
}

const sameEvidence = (
  a: readonly GatePromotionEvidenceRef[],
  b: readonly GatePromotionEvidenceRef[],
): boolean =>
  a.length === b.length &&
  a.every((r, i) => b[i]?.kind === r.kind && b[i]?.id === r.id && b[i]?.title === r.title);

function parseBaseline(
  raw: unknown,
  label: string,
  fail: (check: string, message: string) => void,
): GateBaseline | undefined {
  if (!isRec(raw) || !onlyKeys(raw, ["stdGating", "gates"])) {
    fail("baseline", `${label} must be an object with only "stdGating" and "gates".`);
    return undefined;
  }
  const { stdGating, gates: rawGates } = raw;
  if (
    !Array.isArray(stdGating) ||
    !stdGating.every((x): x is string => typeof x === "string") ||
    !isRec(rawGates)
  ) {
    fail("baseline", `${label} must declare string[] "stdGating" and object "gates".`);
    return undefined;
  }
  let valid = true;
  const bad = (id: string, msg: string): void => {
    fail(id, msg);
    valid = false;
  };
  if (!isSortedUnique(stdGating))
    bad("baseline", `${label} "stdGating" must be sorted without duplicates.`);
  if (!isSortedUnique(Object.keys(rawGates)))
    bad("baseline", `${label} "gates" keys must be sorted.`);
  const stdSet = new Set(stdGating);
  const gates: Record<string, GateBaselineEntry> = {};
  for (const [id, entry] of Object.entries(rawGates)) {
    if (stdSet.has(id)) bad(id, `${label} lists "${id}" in both "stdGating" and "gates".`);
    if (!isRec(entry)) {
      bad(id, `${label} gate entry must be an object with "status".`);
      continue;
    }
    const status = entry["status"];
    if (status === "advisory" || status === "grandfathered") {
      if (!onlyKeys(entry, ["status"])) bad(id, `${label} "${status}" entry has unknown keys.`);
      else gates[id] = { status };
    } else if (status === "promoted") {
      const evidence = parseEvidence(entry["evidence"]);
      if (
        !onlyKeys(entry, ["status", "case", "decision", "evidence"]) ||
        !isCaseId(entry["case"]) ||
        !isDecisionId(entry["decision"]) ||
        !evidence
      ) {
        bad(id, `${label} "promoted" needs case (c-N), decision (f-N#I), and case-kind evidence.`);
      } else {
        gates[id] = {
          status: "promoted",
          case: entry["case"],
          decision: entry["decision"],
          evidence,
        };
      }
    } else bad(id, `${label} entry has invalid status ${JSON.stringify(status)}.`);
  }
  return valid ? { stdGating, gates } : undefined;
}

type Token = { readonly kind: "id" | "str" | "punc"; readonly value: string };

// Single-pass lexer: comments act as token separators so `1// c\nimport` never merges tokens.
function tokenize(src: string): readonly Token[] {
  const tokens: Token[] = [];
  for (let i = 0; i < src.length;) {
    const ch = src[i] ?? "";
    const next = src[i + 1] ?? "";
    if (/\s/.test(ch)) {
      i += 1;
    } else if (ch === "/" && next === "/") {
      i += 2;
      while (i < src.length && src[i] !== "\n") i += 1;
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < src.length && !(src[i] === "*" && src[i + 1] === "/")) i += 1;
      i += 2;
    } else if (ch === '"' || ch === "'" || ch === "`") {
      let val = "";
      i += 1;
      while (i < src.length && src[i] !== ch) {
        if (src[i] === "\\" && i + 1 < src.length) i += 2;
        else val += src[i++] ?? "";
      }
      i += 1;
      tokens.push({ kind: "str", value: ch === "`" ? "" : val });
    } else if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < src.length && /[A-Za-z0-9_$]/.test(src[end] ?? "")) end += 1;
      tokens.push({ kind: "id", value: src.slice(i, end) });
      i = end;
    } else {
      tokens.push({ kind: "punc", value: ch });
      i += 1;
    }
  }
  return tokens;
}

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
  libDir: string,
  rootDir: string,
  fail: (check: string, message: string) => void,
): void {
  for (const abs of listSourceFiles(libDir)) {
    if (posix(path.relative(libDir, abs)) === CHECKS_HELPER_REL) continue;
    const rel = posix(path.relative(rootDir, abs));
    const tokens = tokenize(fs.readFileSync(abs, "utf8"));
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok?.kind !== "id" || tokens[i - 1]?.value === ".") continue;
      if (tok.value === "import" && tokens[i + 1]?.value === "(") {
        if (tokens[i + 2]?.kind === "str" && tokens[i + 2]?.value === "telar/spec") {
          fail(rel, `Dynamic import("telar/spec") in ${rel} bypasses guildCheck().`);
        }
        continue;
      }
      if (tok.value !== "import" && tok.value !== "export") continue;
      let j = i + 1;
      const [t1, t2] = [tokens[j], tokens[j + 1]];
      if (
        t1?.kind === "id" &&
        t1.value === "type" &&
        t2 !== undefined &&
        (t2.value === "{" ||
          t2.value === "*" ||
          (t2.kind === "id" && t2.value !== "from" && t2.value !== "as"))
      ) {
        continue;
      }
      let [hasStar, importsCheck, inBraces, itemStart, itemType] = [
        false,
        false,
        false,
        true,
        false,
      ];
      for (; j < tokens.length; j += 1) {
        const cur = tokens[j];
        if (!cur) break;
        if (!inBraces) {
          if (cur.value === ";" || cur.kind === "str") break;
          if (
            cur.kind === "id" &&
            (cur.value === "from" || cur.value === "import" || cur.value === "export")
          )
            break;
          if (cur.value === "*") hasStar = true;
          else if (cur.value === "{") [inBraces, itemStart, itemType] = [true, true, false];
        } else if (cur.value === "}") inBraces = false;
        else if (cur.value === ",") [itemStart, itemType] = [true, false];
        else if (itemStart && (cur.kind === "id" || cur.kind === "str")) {
          const next = tokens[j + 1];
          if (
            cur.kind === "id" &&
            cur.value === "type" &&
            (next?.kind === "str" || (next?.kind === "id" && next.value !== "as"))
          )
            itemType = true;
          else {
            if (!itemType && cur.value === "check") importsCheck = true;
            itemStart = false;
          }
        }
      }
      if (
        tokens[j]?.kind === "id" &&
        tokens[j]?.value === "from" &&
        tokens[j + 1]?.kind === "str"
      ) {
        if (tokens[j + 1]?.value === "telar/spec") {
          if (hasStar)
            fail(rel, `Namespace/star import of "telar/spec" in ${rel}; use guildCheck().`);
          if (importsCheck) fail(rel, `Raw telar/spec check() import in ${rel}; use guildCheck().`);
        }
        i = j + 1;
      }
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
  if (!tryOr(() => (gitOut(rootDir, ["cat-file", "-e", specPath]), true), false)) return undefined;
  const raw = tryOr<unknown>(() => JSON.parse(gitOut(rootDir, ["show", specPath])), undefined);
  return parseBaseline(raw, `${base}:${baselineRel}`, fail);
}

function validPromotion(
  id: string,
  promo: GatePromotion,
  fail: (c: string, m: string) => void,
): boolean {
  if (promo.kind === "grandfathered") return true;
  if (
    promo.kind !== "promoted" ||
    !isCaseId(promo.case) ||
    !isDecisionId(promo.decision) ||
    parseEvidence(promo.evidence) === undefined
  ) {
    fail(
      id,
      `PROMOTED_GUILD_CHECKS["${id}"] needs case (c-N), decision (f-N#I), and case-kind evidence.`,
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
      if (!baseStdSet.has(id)) fail(id, `Cannot grow "stdGating" with "${id}" against ${base}.`);
    }
    for (const [id, entry] of Object.entries(baseline.gates)) {
      const prev = baseBaseline.gates[id];
      if (entry.status === "grandfathered" && prev?.status !== "grandfathered") {
        fail(id, `Cannot add "${id}" as "grandfathered" against ${base}; set may only shrink.`);
      } else if (entry.status === "promoted" && prev === undefined) {
        fail(
          id,
          `New check "${id}" cannot start gating against ${base}; land as "advisory" first.`,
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
        fail(id, `Compiled specs disagree on advisory for "${id}".`);
      compiled.set(id, isAdv);
    }
  }

  const stdSet = new Set(baseline.stdGating);
  for (const id of [...compiled.keys()].toSorted(cmp)) {
    const isAdvisory = compiled.get(id) === true;
    const gateEntry = baseline.gates[id];
    const promo = Object.hasOwn(promotedChecks, id) ? promotedChecks[id] : undefined;
    if (stdSet.has(id)) {
      if (isAdvisory) fail(id, `stdGating check "${id}" compiled as advisory.`);
      if (promo !== undefined)
        fail(id, `stdGating check "${id}" must not be in PROMOTED_GUILD_CHECKS.`);
      continue;
    }
    if (gateEntry === undefined) {
      fail(id, `Compiled check "${id}" is missing from ${baselineRel}.`);
      continue;
    }
    if (gateEntry.status === "advisory") {
      if (!isAdvisory) fail(id, `Advisory check "${id}" compiled as gating.`);
      if (promo !== undefined)
        fail(id, `Advisory check "${id}" must not be in PROMOTED_GUILD_CHECKS.`);
    } else if (gateEntry.status === "grandfathered") {
      if (isAdvisory) fail(id, `Grandfathered check "${id}" compiled as advisory.`);
      if (promo?.kind !== "grandfathered")
        fail(id, `Grandfathered check "${id}" missing from PROMOTED_GUILD_CHECKS.`);
    } else {
      if (isAdvisory) fail(id, `Promoted check "${id}" compiled as advisory.`);
      if (promo?.kind !== "promoted") {
        fail(id, `Promoted check "${id}" has no promoted entry in PROMOTED_GUILD_CHECKS.`);
      } else if (
        validPromotion(id, promo, fail) &&
        (promo.case !== gateEntry.case ||
          promo.decision !== gateEntry.decision ||
          !sameEvidence(promo.evidence, gateEntry.evidence))
      ) {
        fail(
          id,
          `Promotion metadata for "${id}" in ${baselineRel} does not match PROMOTED_GUILD_CHECKS.`,
        );
      }
    }
  }

  for (const id of [...baseline.stdGating, ...Object.keys(baseline.gates).toSorted(cmp)]) {
    if (!compiled.has(id)) fail(id, `Stale check "${id}" in ${baselineRel}.`);
  }
  for (const id of Object.keys(promotedChecks).toSorted(cmp)) {
    const promo = promotedChecks[id];
    if (promo !== undefined) validPromotion(id, promo, fail);
    if (!compiled.has(id)) fail(id, `Stale entry "${id}" in PROMOTED_GUILD_CHECKS.`);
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
