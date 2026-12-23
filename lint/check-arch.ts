import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "rolldown/experimental";

export interface ArchBaseline {
  readonly maxFunctionLines: number;
  readonly functionCeilings: Readonly<Record<string, number>>;
  readonly deadExports: readonly string[];
}

export interface ArchFinding {
  readonly kind: "function-size" | "dead-export" | "baseline" | "global-date";
  readonly target: string;
  readonly message: string;
}

export interface ArchSnapshot {
  readonly filesChecked: number;
  readonly functionsOverLimit: Readonly<Record<string, number>>;
  readonly deadExports: readonly string[];
  readonly globalDateUses: readonly string[];
}

const ROOT = path.resolve(import.meta.dirname, "..");
const BASELINE_REL = "lint/arch-baseline.json";
const GENERATED_FILES: ReadonlySet<string> = new Set([
  "installation/installation.mjs",
  "installation/installation.d.mts",
]);
const FUNCTION_NODE_TYPES: ReadonlySet<string> = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

interface AstNode {
  readonly type: string;
  readonly start?: number;
  readonly end?: number;
  readonly [key: string]: unknown;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAstNode(value: unknown): value is AstNode {
  return isRecord(value) && typeof value["type"] === "string";
}

function sortedEntries<T>(record: Readonly<Record<string, T>>): readonly [string, T][] {
  return Object.entries(record).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function resolveRel(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const clean = specifier.replace(/[?#].*$/, "");
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), clean));
  return resolved.startsWith("..") ? null : resolved;
}

function isModuleSurface(file: string): boolean {
  return /^modules\/[^/]+\/index\.ts$/.test(file);
}

function isProductionModuleFile(file: string): boolean {
  return (
    file.startsWith("modules/") &&
    file.endsWith(".ts") &&
    !file.includes("/tests/") &&
    !file.startsWith("modules/scenarios/")
  );
}

function computeLineStarts(source: string): readonly number[] {
  const starts: number[] = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const start = lineStarts[mid] ?? 0;
    if (start <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function computeCodeLinePrefix(
  source: string,
  lineStarts: readonly number[],
  comments: readonly { readonly start: number; readonly end: number }[],
): readonly number[] {
  const lineCount = lineStarts.length;
  const masked = source.split("");
  for (const comment of comments) {
    const start = Math.max(0, comment.start);
    const end = Math.min(masked.length, comment.end);
    for (let i = start; i < end; i += 1) {
      if (masked[i] !== "\n") masked[i] = " ";
    }
  }
  const clean = masked.join("");
  const prefix: number[] = [0];
  for (let line = 0; line < lineCount; line += 1) {
    const from = lineStarts[line] ?? 0;
    const to = line + 1 < lineCount ? (lineStarts[line + 1] ?? clean.length) : clean.length;
    const hasCode = clean.slice(from, to).trim().length > 0 ? 1 : 0;
    prefix.push((prefix[line] ?? 0) + hasCode);
  }
  return prefix;
}

function nodeName(node: AstNode, parent: AstNode | null): string | null {
  const id = node["id"];
  if (isAstNode(id) && typeof id["name"] === "string") return id["name"];
  if (parent !== null) {
    if (parent.type === "VariableDeclarator") {
      const pid = parent["id"];
      if (isAstNode(pid) && typeof pid["name"] === "string") return pid["name"];
    }
    if (parent.type === "Property" || parent.type === "MethodDefinition") {
      const key = parent["key"];
      if (isAstNode(key) && typeof key["name"] === "string") return key["name"];
    }
  }
  return null;
}

function collectLongFunctions(
  file: string,
  source: string,
  program: unknown,
  comments: readonly { readonly start: number; readonly end: number }[],
  maxLines: number,
  out: Record<string, number>,
): void {
  const lineStarts = computeLineStarts(source);
  const codePrefix = computeCodeLinePrefix(source, lineStarts, comments);
  const seenNames = new Map<string, number>();

  function visit(node: unknown, parent: AstNode | null): void {
    if (!isAstNode(node)) return;
    if (
      FUNCTION_NODE_TYPES.has(node.type) &&
      typeof node.start === "number" &&
      typeof node.end === "number"
    ) {
      const startLine = offsetToLine(lineStarts, node.start);
      const endLine = offsetToLine(lineStarts, Math.max(node.start, node.end - 1));
      const codeLines = (codePrefix[endLine + 1] ?? 0) - (codePrefix[startLine] ?? 0);
      if (codeLines > maxLines) {
        const rawName = nodeName(node, parent) ?? `<anon>@${String(startLine + 1)}`;
        const count = (seenNames.get(rawName) ?? 0) + 1;
        seenNames.set(rawName, count);
        const key = count === 1 ? `${file}::${rawName}` : `${file}::${rawName}#${String(count)}`;
        out[key] = codeLines;
      }
    }
    for (const [k, child] of Object.entries(node)) {
      if (k === "start" || k === "end" || k === "type") continue;
      if (Array.isArray(child)) {
        for (const item of child) visit(item, node);
      } else if (isAstNode(child)) {
        visit(child, node);
      }
    }
  }
  visit(program, null);
}

function patternNames(pattern: unknown, out: string[]): void {
  if (!isAstNode(pattern)) return;
  switch (pattern.type) {
    case "Identifier":
      if (typeof pattern["name"] === "string") out.push(pattern["name"]);
      return;
    case "AssignmentPattern":
      patternNames(pattern["left"], out);
      return;
    case "RestElement":
      patternNames(pattern["argument"], out);
      return;
    case "TSParameterProperty":
      patternNames(pattern["parameter"], out);
      return;
    case "ObjectPattern":
      for (const prop of Array.isArray(pattern["properties"]) ? pattern["properties"] : []) {
        patternNames(isAstNode(prop) && prop.type === "Property" ? prop["value"] : prop, out);
      }
      return;
    case "ArrayPattern":
      for (const el of Array.isArray(pattern["elements"]) ? pattern["elements"] : []) {
        patternNames(el, out);
      }
      return;
    default:
  }
}

function statementNames(statement: unknown, out: string[]): void {
  if (!isAstNode(statement) || statement["declare"] === true) return;
  switch (statement.type) {
    case "VariableDeclaration":
      for (const d of Array.isArray(statement["declarations"]) ? statement["declarations"] : []) {
        if (isAstNode(d)) patternNames(d["id"], out);
      }
      return;
    case "FunctionDeclaration":
    case "ClassDeclaration":
    case "TSEnumDeclaration":
      patternNames(statement["id"], out);
      return;
    case "ImportDeclaration":
      for (const spec of Array.isArray(statement["specifiers"]) ? statement["specifiers"] : []) {
        if (isAstNode(spec)) patternNames(spec["local"], out);
      }
      return;
    case "ExportNamedDeclaration":
    case "ExportDefaultDeclaration":
      statementNames(statement["declaration"], out);
      return;
    default:
  }
}

function hoistedVarNames(node: unknown, out: string[]): void {
  if (!isAstNode(node) || FUNCTION_NODE_TYPES.has(node.type) || node["declare"] === true) return;
  if (node.type === "VariableDeclaration" && node["kind"] === "var") statementNames(node, out);
  for (const [k, child] of Object.entries(node)) {
    if (k === "start" || k === "end" || k === "type") continue;
    if (Array.isArray(child)) {
      for (const item of child) hoistedVarNames(item, out);
    } else if (isAstNode(child)) {
      hoistedVarNames(child, out);
    }
  }
}

function scopeNames(node: AstNode): readonly string[] {
  const out: string[] = [];
  if (FUNCTION_NODE_TYPES.has(node.type)) {
    hoistedVarNames(node["body"], out);
    patternNames(node["id"], out);
    for (const param of Array.isArray(node["params"]) ? node["params"] : []) {
      patternNames(param, out);
    }
  } else if (node.type === "CatchClause") {
    patternNames(node["param"], out);
  } else if (node.type === "ForStatement") {
    statementNames(node["init"], out);
  } else if (node.type === "ForInStatement" || node.type === "ForOfStatement") {
    statementNames(node["left"], out);
  } else if (node.type === "ClassExpression") {
    patternNames(node["id"], out);
  } else if (
    node.type === "Program" ||
    node.type === "BlockStatement" ||
    node.type === "StaticBlock"
  ) {
    if (node.type === "Program") hoistedVarNames(node, out);
    for (const statement of Array.isArray(node["body"]) ? node["body"] : []) {
      statementNames(statement, out);
    }
  }
  return out;
}

function isGlobalDateReference(node: AstNode, parent: AstNode | null, parentKey: string): boolean {
  if (node.type !== "Identifier" || node["name"] !== "Date" || parent === null) return false;
  if (parentKey === "key" || parentKey === "label" || parentKey === "exported") return false;
  if (parent.type === "MemberExpression" && parentKey === "property") {
    return parent["computed"] === true;
  }
  if (parent.type.startsWith("TS")) return parentKey === "expression";
  return !(
    parent.type === "ImportSpecifier" ||
    parent.type === "ExportSpecifier" ||
    parent.type === "LabeledStatement" ||
    parent.type === "BreakStatement" ||
    parent.type === "ContinueStatement"
  );
}

function collectGlobalDateUses(file: string, source: string, program: unknown): readonly string[] {
  const lineStarts = computeLineStarts(source);
  const uses: string[] = [];
  const bound: string[] = [];
  function visit(node: unknown, parent: AstNode | null, parentKey: string): void {
    if (!isAstNode(node) || node["declare"] === true) return;
    const names = scopeNames(node);
    bound.push(...names);
    if (
      typeof node.start === "number" &&
      isGlobalDateReference(node, parent, parentKey) &&
      !bound.includes("Date")
    ) {
      uses.push(`${file}:${String(offsetToLine(lineStarts, node.start) + 1)}`);
    }
    for (const [k, child] of Object.entries(node)) {
      if (k === "start" || k === "end" || k === "type") continue;
      if (Array.isArray(child)) {
        for (const item of child) visit(item, node, k);
      } else if (isAstNode(child)) {
        visit(child, node, k);
      }
    }
    bound.length -= names.length;
  }
  visit(program, null, "");
  return uses;
}

function collectNamespaceUsage(
  program: unknown,
  namespaces: ReadonlyMap<string, string>,
  onMember: (target: string, name: string) => void,
  onWhole: (target: string) => void,
): void {
  if (namespaces.size === 0) return;
  function visit(node: unknown, parent: AstNode | null, parentKey: string): void {
    if (!isAstNode(node)) return;
    if (node.type === "ImportNamespaceSpecifier") return;
    if (node.type === "MemberExpression" && node["computed"] !== true) {
      const obj = node["object"];
      const prop = node["property"];
      if (
        isAstNode(obj) &&
        obj.type === "Identifier" &&
        typeof obj["name"] === "string" &&
        isAstNode(prop) &&
        prop.type === "Identifier" &&
        typeof prop["name"] === "string"
      ) {
        const target = namespaces.get(obj["name"]);
        if (target !== undefined) {
          onMember(target, prop["name"]);
          return;
        }
      }
    }
    if (node.type === "TSQualifiedName") {
      const left = node["left"];
      const right = node["right"];
      if (
        isAstNode(left) &&
        left.type === "Identifier" &&
        typeof left["name"] === "string" &&
        isAstNode(right) &&
        right.type === "Identifier" &&
        typeof right["name"] === "string"
      ) {
        const target = namespaces.get(left["name"]);
        if (target !== undefined) {
          onMember(target, right["name"]);
          return;
        }
      }
    }
    if (
      node.type === "Identifier" &&
      typeof node["name"] === "string" &&
      parentKey !== "property" &&
      parentKey !== "key" &&
      parent?.type !== "ImportSpecifier" &&
      parent?.type !== "ExportSpecifier"
    ) {
      const target = namespaces.get(node["name"]);
      if (target !== undefined) onWhole(target);
    }
    for (const [k, child] of Object.entries(node)) {
      if (k === "start" || k === "end" || k === "type") continue;
      if (Array.isArray(child)) {
        for (const item of child) visit(item, node, k);
      } else if (isAstNode(child)) {
        visit(child, node, k);
      }
    }
  }
  visit(program, null, "");
}

export function analyzeSources(
  sources: Readonly<Record<string, string>>,
  maxFunctionLines: number,
): ArchSnapshot {
  const functionsOverLimit: Record<string, number> = {};
  const globalDateUses: string[] = [];
  const directExports = new Map<string, Set<string>>();
  const starExports = new Map<string, string[]>();
  const importedNames = new Map<string, Set<string>>();
  const wildcardImported = new Set<string>();

  const addImport = (target: string | null, name: string): void => {
    if (target === null) return;
    let set = importedNames.get(target);
    if (set === undefined) {
      set = new Set();
      importedNames.set(target, set);
    }
    set.add(name);
  };

  const fileList = Object.keys(sources).toSorted();
  for (const file of fileList) {
    const src = sources[file] ?? "";
    const parsed = parseSync(file, src);
    if (isProductionModuleFile(file)) {
      collectLongFunctions(
        file,
        src,
        parsed.program,
        parsed.comments,
        maxFunctionLines,
        functionsOverLimit,
      );
      globalDateUses.push(...collectGlobalDateUses(file, src, parsed.program));
    }
    const exps = new Set<string>();
    const stars: string[] = [];
    const namespaces = new Map<string, string>();
    for (const imp of parsed.module.staticImports) {
      const target = resolveRel(file, imp.moduleRequest.value);
      if (target === null) continue;
      for (const entry of imp.entries) {
        if (entry.importName.kind === "Name" && entry.importName.name !== null) {
          addImport(target, entry.importName.name);
        } else if (entry.importName.kind === "NamespaceObject") {
          namespaces.set(entry.localName.value, target);
        }
      }
    }
    for (const exp of parsed.module.staticExports) {
      for (const entry of exp.entries) {
        const req = entry.moduleRequest?.value ?? null;
        const target = req === null ? null : resolveRel(file, req);
        if (entry.importName.kind === "AllButDefault" && target !== null) {
          stars.push(target);
          wildcardImported.add(target);
        } else {
          if (entry.exportName.kind === "Name" && entry.exportName.name !== null) {
            exps.add(entry.exportName.name);
          }
          if (entry.importName.kind === "Name" && entry.importName.name !== null) {
            addImport(target, entry.importName.name);
          }
        }
      }
    }
    for (const dyn of parsed.module.dynamicImports) {
      const raw = src.slice(dyn.moduleRequest.start + 1, dyn.moduleRequest.end - 1);
      const target = resolveRel(file, raw);
      if (target !== null) wildcardImported.add(target);
    }
    collectNamespaceUsage(
      parsed.program,
      namespaces,
      (target, name) => addImport(target, name),
      (target) => wildcardImported.add(target),
    );
    directExports.set(file, exps);
    starExports.set(file, stars);
  }

  const collectSurface = (file: string, seen: Set<string>): Set<string> => {
    if (seen.has(file)) return new Set();
    seen.add(file);
    const out = new Set<string>(directExports.get(file) ?? []);
    for (const target of starExports.get(file) ?? []) {
      for (const name of collectSurface(target, seen)) out.add(name);
    }
    return out;
  };

  const deadSet = new Set<string>();
  for (const file of fileList) {
    if (!file.startsWith("modules/") || file.includes("/tests/")) continue;
    if (isModuleSurface(file)) {
      if (wildcardImported.has(file)) continue;
      const used = importedNames.get(file) ?? new Set();
      for (const name of collectSurface(file, new Set())) {
        if (!used.has(name)) deadSet.add(`${file}::${name}`);
      }
    } else {
      if (wildcardImported.has(file)) continue;
      const used = importedNames.get(file) ?? new Set();
      for (const name of directExports.get(file) ?? []) {
        if (!used.has(name)) deadSet.add(`${file}::${name}`);
      }
    }
  }

  return {
    filesChecked: fileList.length,
    functionsOverLimit,
    deadExports: [...deadSet].toSorted(),
    globalDateUses,
  };
}

export function parseArchBaseline(raw: unknown): ArchBaseline {
  if (
    !isRecord(raw) ||
    typeof raw["maxFunctionLines"] !== "number" ||
    !Number.isInteger(raw["maxFunctionLines"]) ||
    raw["maxFunctionLines"] <= 0 ||
    !isRecord(raw["functionCeilings"]) ||
    !Array.isArray(raw["deadExports"])
  ) {
    throw new Error(
      `${BASELINE_REL} must contain integer maxFunctionLines, object functionCeilings, and array deadExports`,
    );
  }
  const maxFunctionLines = raw["maxFunctionLines"];
  const functionCeilings: Record<string, number> = {};
  for (const [key, limit] of Object.entries(raw["functionCeilings"])) {
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= maxFunctionLines) {
      throw new Error(
        `${BASELINE_REL}: function ceiling for ${key} must be an integer > maxFunctionLines`,
      );
    }
    functionCeilings[key] = limit;
  }
  const deadExports: string[] = [];
  for (const item of raw["deadExports"]) {
    if (typeof item !== "string" || !item.includes("::")) {
      throw new Error(`${BASELINE_REL}: deadExports entries must be "file::symbol" strings`);
    }
    deadExports.push(item);
  }
  return { maxFunctionLines, functionCeilings, deadExports };
}

export function checkArch(input: {
  readonly snapshot: ArchSnapshot;
  readonly baseline: ArchBaseline;
  readonly previousBaseline?: ArchBaseline;
}): readonly ArchFinding[] {
  const findings: ArchFinding[] = [];
  const { maxFunctionLines, functionCeilings, deadExports } = input.baseline;
  const { functionsOverLimit } = input.snapshot;

  for (const [key, actual] of sortedEntries(functionsOverLimit)) {
    const ceiling = functionCeilings[key];
    if (ceiling === undefined) {
      findings.push({
        kind: "function-size",
        target: key,
        message: `${key}: ${String(actual)} code lines exceeds limit ${String(maxFunctionLines)}. Split into smaller functions.`,
      });
    } else if (actual > ceiling) {
      findings.push({
        kind: "function-size",
        target: key,
        message: `${key}: grew to ${String(actual)} code lines (ceiling ${String(ceiling)}). Split it instead of raising the ceiling.`,
      });
    }
  }
  for (const [key, ceiling] of sortedEntries(functionCeilings)) {
    const actual = functionsOverLimit[key];
    if (actual === undefined) {
      findings.push({
        kind: "baseline",
        target: key,
        message: `${BASELINE_REL}: stale function ceiling ${key} (now <= ${String(maxFunctionLines)} lines or removed). Delete it.`,
      });
    } else if (actual < ceiling) {
      findings.push({
        kind: "baseline",
        target: key,
        message: `${BASELINE_REL}: ${key} shrank from ${String(ceiling)} to ${String(actual)} lines. Lower its ceiling.`,
      });
    }
  }

  for (const use of input.snapshot.globalDateUses) {
    findings.push({
      kind: "global-date",
      target: use,
      message: `${use}: the global Date does not exist in QuickJS modules. Use parseIsoMs from modules/world/iso-time.ts.`,
    });
  }

  const allowedDead = new Set(deadExports);
  const actualDead = new Set(input.snapshot.deadExports);
  for (const entry of input.snapshot.deadExports) {
    if (!allowedDead.has(entry)) {
      findings.push({
        kind: "dead-export",
        target: entry,
        message: `${entry}: exported symbol has zero consumers in the repo. Remove the export or wire a caller.`,
      });
    }
  }
  for (const entry of deadExports) {
    if (!actualDead.has(entry)) {
      findings.push({
        kind: "baseline",
        target: entry,
        message: `${BASELINE_REL}: stale deadExport ${entry} (now used or deleted). Remove it.`,
      });
    }
  }

  if (input.previousBaseline !== undefined) {
    const prevFns = input.previousBaseline.functionCeilings;
    for (const [key, ceiling] of sortedEntries(functionCeilings)) {
      const prev = prevFns[key];
      if (prev === undefined) {
        findings.push({
          kind: "baseline",
          target: key,
          message: `${BASELINE_REL}: cannot grandfather new long function ${key} (baseline only shrinks).`,
        });
      } else if (ceiling > prev) {
        findings.push({
          kind: "baseline",
          target: key,
          message: `${BASELINE_REL}: cannot raise function ceiling for ${key} from ${String(prev)} to ${String(ceiling)} (baseline only shrinks).`,
        });
      }
    }
    const prevDead = new Set(input.previousBaseline.deadExports);
    for (const entry of deadExports) {
      if (!prevDead.has(entry)) {
        findings.push({
          kind: "baseline",
          target: entry,
          message: `${BASELINE_REL}: cannot grandfather new dead export ${entry} (baseline only shrinks).`,
        });
      }
    }
  }

  return findings;
}

function trackedSourceFiles(root: string): readonly string[] {
  const stdout = execFileSync(
    "git",
    ["-c", "core.fsmonitor=false", "ls-files", "*.ts", "**/*.ts", "*.mjs", "**/*.mjs"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  return stdout
    .split("\n")
    .filter((line) => line.length > 0 && !GENERATED_FILES.has(line))
    .toSorted();
}

function readPreviousBaseline(root: string): ArchBaseline | undefined {
  const baseRef =
    process.env["ARCH_BASE"] ??
    (process.env["GITHUB_BASE_REF"] !== undefined && process.env["GITHUB_BASE_REF"].length > 0
      ? `origin/${process.env["GITHUB_BASE_REF"]}`
      : undefined);
  if (baseRef === undefined || baseRef.length === 0) return undefined;
  try {
    const raw = execFileSync("git", ["show", `${baseRef}:${BASELINE_REL}`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return parseArchBaseline(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function main(): void {
  const writeMode = process.argv.includes("--write");
  const baselinePath = path.join(ROOT, BASELINE_REL);
  const sources: Record<string, string> = {};
  for (const rel of trackedSourceFiles(ROOT)) {
    sources[rel] = fs.readFileSync(path.join(ROOT, rel), "utf8");
  }
  const existing = fs.existsSync(baselinePath)
    ? parseArchBaseline(JSON.parse(fs.readFileSync(baselinePath, "utf8")))
    : { maxFunctionLines: 100, functionCeilings: {}, deadExports: [] };
  const snapshot = analyzeSources(sources, existing.maxFunctionLines);

  if (writeMode) {
    const sortedCeilings: Record<string, number> = {};
    for (const [k, v] of sortedEntries(snapshot.functionsOverLimit)) sortedCeilings[k] = v;
    const next: ArchBaseline = {
      maxFunctionLines: existing.maxFunctionLines,
      functionCeilings: sortedCeilings,
      deadExports: snapshot.deadExports,
    };
    fs.writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    process.stdout.write(
      `arch: wrote ${BASELINE_REL} (${String(Object.keys(sortedCeilings).length)} long functions, ${String(next.deadExports.length)} dead exports)\n`,
    );
    return;
  }

  const previousBaseline = readPreviousBaseline(ROOT);
  const findings = checkArch({
    snapshot,
    baseline: existing,
    ...(previousBaseline === undefined ? {} : { previousBaseline }),
  });
  if (findings.length > 0) {
    for (const f of findings) process.stderr.write(`arch: ${f.message}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `arch: ${String(snapshot.filesChecked)} files checked (fn <= ${String(existing.maxFunctionLines)} lines, ${String(Object.keys(existing.functionCeilings).length)} grandfathered fns, ${String(existing.deadExports.length)} grandfathered dead exports)\n`,
  );
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main();
}
