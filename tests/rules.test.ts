import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const OXLINT_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "oxlint");
const TSRS_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "tsrs");
const OXLINT_CONFIG = path.join(REPO_ROOT, ".oxlintrc.json");
const BASE_TSCONFIG = path.join(REPO_ROOT, "tsconfig.json");

interface CommandResult {
  readonly exitCode: number;
  readonly output: string;
}

interface ExecError {
  readonly code?: number | string;
  readonly stdout?: string;
  readonly stderr?: string;
}

function isExecError(value: unknown): value is ExecError {
  return typeof value === "object" && value !== null;
}

async function runTool(bin: string, args: readonly string[], cwd: string): Promise<CommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, [...args], { cwd });
    return { exitCode: 0, output: `${stdout}${stderr}` };
  } catch (error: unknown) {
    if (isExecError(error)) {
      const code = typeof error.code === "number" ? error.code : 1;
      const stdout = typeof error.stdout === "string" ? error.stdout : "";
      const stderr = typeof error.stderr === "string" ? error.stderr : "";
      return { exitCode: code, output: `${stdout}${stderr}` };
    }
    throw error;
  }
}

async function withSandbox<T>(
  files: Readonly<Record<string, string>>,
  run: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "telar-guild-rules-"));
  try {
    await symlink(path.join(REPO_ROOT, "node_modules"), path.join(dir, "node_modules"), "dir");
    await writeFile(path.join(dir, ".gitignore"), "node_modules/\n");
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ type: "module" }));
    await writeFile(
      path.join(dir, "tsconfig.json"),
      JSON.stringify(
        {
          extends: BASE_TSCONFIG,
          include: ["**/*.ts"],
        },
        null,
        2,
      ),
    );
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(dir, relPath);
      await mkdir(path.dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content);
    }
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type Files = Readonly<Record<string, string>>;

async function lint(files: Files, exitCode: 0 | 1): Promise<unknown> {
  const result = await withSandbox(files, (dir) =>
    runTool(
      OXLINT_BIN,
      [
        "--type-aware",
        "--deny-warnings",
        "--format",
        "json",
        "-c",
        OXLINT_CONFIG,
        ...Object.keys(files),
      ],
      dir,
    ),
  );
  expect(result.exitCode, result.output).toBe(exitCode);
  const report: unknown = JSON.parse(result.output);
  expect(report).toMatchObject({ number_of_files: Object.keys(files).length });
  return report;
}

// Run the real CLI once per project. A failure only counts for the file and rule under test.
function violations<T extends Files>(files: T) {
  let run: Promise<unknown> | undefined;
  return async (filename: keyof T, code: string): Promise<void> => {
    run ??= lint(files, 1);
    expect(await run).toHaveProperty(
      "diagnostics",
      expect.arrayContaining([expect.objectContaining({ filename, code })]),
    );
  };
}

function typecheckSandbox(files: Files): Promise<CommandResult> {
  return withSandbox(files, (dir) => runTool(TSRS_BIN, ["--noEmit"], dir));
}

const baseFiles = {
  "modules/config/lib/internal.ts": "export type Secret = number;\nexport const secret = 1;",
  "modules/config/index.ts": 'export { secret, type Secret } from "./lib/internal.ts";',
  "modules/config/tests/fixture.ts": "export const fixture = 2;",
};
const dagFiles = {
  ...baseFiles,
  "modules/primitives/lib/base.ts": "export const base = 1;",
  "modules/primitives/index.ts": 'export { base } from "./lib/base.ts";',
  "modules/config/index.ts":
    'export { base } from "../primitives/index.ts";\nexport { secret, type Secret } from "./lib/internal.ts";',
  "modules/messages/index.ts": 'export { secret } from "../config/index.ts";',
  "modules/protocols/index.ts": 'export { secret } from "../messages/index.ts";',
  "modules/queries/index.ts": 'export { secret } from "../protocols/index.ts";',
  "modules/scenarios/index.ts":
    'export { secret } from "../queries/index.ts";\nexport type ScenarioId = string;',
};
const processImports = [
  'import { execSync } from "node:child_process";',
  'import { hostname } from "node:os";',
  'import { Worker } from "node:worker_threads";',
  "export const refs: readonly unknown[] = [execSync, hostname, Worker];",
].join("\n");

function dynamicImport(specifier: string): string {
  return (
    "export async function load(): Promise<unknown> { return await import(" + specifier + "); }"
  );
}

let validProject: Promise<unknown> | undefined;
function allowed(): Promise<unknown> {
  return (validProject ??= lint(
    {
      ...dagFiles,
      "modules/config/lib/unknown.ts":
        "export function read(value: unknown): unknown { return value; }",
      "modules/config/lib/narrow.ts":
        "export function lengthOf(value: string | undefined): number { return value === undefined ? 0 : value.length; }",
      "modules/config/lib/await.ts":
        "async function work(): Promise<number> { return 1; }\nexport async function start(): Promise<number> { return await work(); }",
      "modules/config/lib/named.ts": "export const answer = 42;",
      "vitest.config.ts":
        "const config: { readonly test: Record<string, never> } = { test: {} };\nexport default config;",
      "modules/config/lib/effect.ts":
        'import * as Effect from "effect/Effect";\nexport const program: Effect.Effect<number> = Effect.succeed(1);',
      "modules/scenarios/lib/a.ts": "export const a: number = 1;",
      "modules/scenarios/lib/b.ts": 'import { a } from "./a.ts";\nexport const b: number = a + 1;',

      "modules/config/lib/peer.ts":
        'import { secret } from "./internal.ts";\nexport const doubled: number = secret * 2;',
      "modules/protocols/lib/use.ts":
        'import { secret } from "../../config/index.ts";\nexport const exposed: number = secret;',
      "modules/config/tests/public.test.ts":
        'import { secret } from "../index.ts";\nimport { fixture } from "./fixture.ts";\nexport const total: number = secret + fixture;',
      "modules/scenarios/lib/good.ts": dynamicImport('"../../config/index.ts"'),
      "modules/world/runners/probe.ts": processImports,
      "modules/protocols/lib/probe.test.ts": processImports,
      "modules/protocols/tests/probe.ts": processImports,
    },
    0,
  ));
}

const ruleFailure = violations({
  ...baseFiles,
  "modules/config/lib/any.ts": "export function read(value: any): unknown { return value; }",
  "modules/config/lib/assert.ts":
    "export function lengthOf(value: string | undefined): number { return value!.length; }",
  "modules/config/lib/float.ts":
    "async function work(): Promise<number> { return 1; }\nexport function start(): void { work(); }",
  "modules/config/lib/default.ts": "export default 42;",
  "modules/config/lib/effect.ts":
    'import { Effect } from "effect";\nexport const program: Effect.Effect<number> = Effect.succeed(1);',
  "modules/scenarios/lib/a.ts": 'import { b } from "./b.ts";\nexport const a: number = b + 1;',
  "modules/scenarios/lib/b.ts": 'import { a } from "./a.ts";\nexport const b: number = a + 1;',

  "modules/protocols/lib/internal.ts":
    'import { secret } from "../../config/lib/internal.ts";\nexport const leaked: number = secret;',
  "scripts/run.ts":
    'import { secret } from "../modules/config/lib/internal.ts";\nexport const leaked: number = secret;',
  "modules/config/tests/bad.test.ts":
    'import { secret } from "../lib/internal.ts";\nexport const leaked: number = secret;',
  "modules/protocols/lib/tests.ts":
    'import { fixture } from "../../config/tests/fixture.ts";\nexport const leaked: number = fixture;',
  "modules/config/lib/tests.ts":
    'import { fixture } from "../tests/fixture.ts";\nexport const leaked: number = fixture;',
  "modules/protocols/index.ts": 'export { secret } from "../config/lib/internal.ts";',
  "modules/protocols/lib/dynamic.ts":
    'export async function load(): Promise<number> { const mod = await import("../../config/lib/internal.ts"); return mod.secret; }',
  "modules/protocols/lib/bare.ts":
    'import { secret } from "../../config";\nexport const x: number = secret;',
  "modules/protocols/lib/normalized.ts":
    'import { secret } from "modules/config/index.ts/../lib/internal.ts";\nexport const x: number = secret;',
  "modules/protocols/lib/query.ts":
    'import { secret } from "../../config/lib/internal.ts?bypass=1";\nexport const x: number = secret;',
  "modules/protocols/lib/template.ts": dynamicImport("`../../config/lib/internal.ts`"),
  "tests/bypass.test.ts":
    'import { secret } from "../modules/config/lib/internal.ts";\nexport const x: number = secret;',
  "modules/scenarios/lib/variable.ts":
    'const specifier = "../../config/lib/internal.ts";\n' + dynamicImport("specifier"),
  "modules/scenarios/lib/expr.ts":
    'const sub = "internal.ts";\n' + dynamicImport("`../../config/lib/${sub}`"),
  "modules/scenarios/lib/concat.ts": dynamicImport('"../../config/" + "index.ts"'),
  "modules/protocols/lib/probe.ts": processImports,
});

const dependencyFailure = violations({
  ...dagFiles,
  "modules/primitives/lib/to-config.ts":
    'import { secret } from "../../config/index.ts";\nexport const x: number = secret;',
  "modules/config/lib/to-messages.ts":
    'import { secret } from "../../messages/index.ts";\nexport const x: number = secret;',
  "modules/config/lib/to-protocols.ts":
    'import { secret } from "../../protocols/index.ts";\nexport const x: number = secret;',
  "modules/messages/lib/to-protocols.ts":
    'import { secret } from "../../protocols/index.ts";\nexport const x: number = secret;',
  "modules/protocols/lib/to-queries.ts":
    'import { secret } from "../../queries/index.ts";\nexport const x: number = secret;',
  "modules/protocols/lib/to-scenarios.ts":
    'import { secret } from "../../scenarios/index.ts";\nexport const x: number = secret;',
  "modules/queries/lib/to-scenarios.ts":
    'import { secret } from "../../scenarios/index.ts";\nexport const x: number = secret;',
  "modules/config/inline.ts": 'export type Probe = import("../scenarios/index.ts").ScenarioId;',
  "modules/config/type.ts":
    'import type { ScenarioId } from "../scenarios/index.ts";\nexport type Probe = ScenarioId;',
  "modules/config/named.ts":
    'import { type ScenarioId } from "../scenarios/index.ts";\nexport type Probe = ScenarioId;',
  "modules/protocols/lib/inline.ts":
    'export type Probe = import("../../config/lib/internal.ts").Secret;',
  "modules/protocols/lib/type.ts":
    'import type { Secret } from "../../config/lib/internal.ts";\nexport type Probe = Secret;',
  "modules/protocols/lib/named.ts":
    'import { type Secret } from "../../config/lib/internal.ts";\nexport type Probe = Secret;',
});

async function checkPair(filename: Parameters<typeof ruleFailure>[0], code: string): Promise<void> {
  await Promise.all([allowed(), ruleFailure(filename, code)]);
}

describe("oxlint strict bans", () => {
  it("forbids explicit any and allows unknown", () =>
    checkPair("modules/config/lib/any.ts", "typescript(no-explicit-any)"));
  it("forbids non-null assertions and allows explicit narrowing", () =>
    checkPair("modules/config/lib/assert.ts", "typescript(no-non-null-assertion)"));
  it("forbids floating promises and allows awaited promises", () =>
    checkPair("modules/config/lib/float.ts", "typescript(no-floating-promises)"));
  it("forbids default exports in source modules and allows tool config overrides", () =>
    checkPair("modules/config/lib/default.ts", "import(no-default-export)"));
  it("forbids barrel imports of effect and allows subpath imports", () =>
    checkPair("modules/config/lib/effect.ts", "eslint(no-restricted-imports)"));
  it("forbids circular imports within a module and allows acyclic imports", () =>
    checkPair("modules/scenarios/lib/a.ts", "import(no-cycle)"));
});

describe("module seams", () => {
  const deep = "module-seams(no-deep-import)";
  const reverse = "module-seams(no-reverse-dependency)";
  it("allows surface re-exports, intra-lib imports, cross-module surface imports, and tests using index", async () => {
    await allowed();
  });
  it("forbids cross-module deep imports into lib", () =>
    ruleFailure("modules/protocols/lib/internal.ts", deep));
  it("forbids deep imports from outside modules", () => ruleFailure("scripts/run.ts", deep));
  it("forbids module tests from importing private lib directly", () =>
    ruleFailure("modules/config/tests/bad.test.ts", deep));
  it("forbids importing from another module tests directory or from tests into lib", async () => {
    await ruleFailure("modules/protocols/lib/tests.ts", deep);
    await ruleFailure("modules/config/lib/tests.ts", deep);
  });
  it("forbids deep re-exports and deep dynamic imports", async () => {
    await ruleFailure("modules/protocols/index.ts", deep);
    await ruleFailure("modules/protocols/lib/dynamic.ts", deep);
  });
  it("enforces module dependency DAG primitives <- config <- messages <- protocols <- queries <- scenarios", async () => {
    await allowed();
    await dependencyFailure("modules/primitives/lib/to-config.ts", reverse);
    await dependencyFailure("modules/config/lib/to-messages.ts", reverse);
    await dependencyFailure("modules/config/lib/to-protocols.ts", reverse);
    await dependencyFailure("modules/messages/lib/to-protocols.ts", reverse);
    await dependencyFailure("modules/protocols/lib/to-queries.ts", reverse);
    await dependencyFailure("modules/protocols/lib/to-scenarios.ts", reverse);
    await dependencyFailure("modules/queries/lib/to-scenarios.ts", reverse);
  });

  it("catches inline TS import(), import type, and import { type X } across DAG and deep-import rules (F9)", async () => {
    for (const kind of ["inline", "type", "named"] as const) {
      await dependencyFailure(`modules/config/${kind}.ts`, reverse);
      await dependencyFailure(`modules/protocols/lib/${kind}.ts`, deep);
    }
  });

  it("refuses non-index module surface imports and path-obfuscated lib imports", async () => {
    await ruleFailure("modules/protocols/lib/bare.ts", deep);
    await ruleFailure("modules/protocols/lib/normalized.ts", deep);
    await ruleFailure("modules/protocols/lib/query.ts", deep);
    await ruleFailure("modules/protocols/lib/template.ts", deep);
    await ruleFailure("tests/bypass.test.ts", deep);
  });

  it("refuses dynamic import() whose source is not a string literal and allows literal surface imports (T4 F9)", async () => {
    await ruleFailure("modules/scenarios/lib/variable.ts", deep);
    await ruleFailure("modules/scenarios/lib/expr.ts", deep);
    await ruleFailure("modules/scenarios/lib/concat.ts", deep);
    await allowed();
  });
  it("forbids process/OS/worker_threads imports outside modules/world/runners and tests", async () => {
    await ruleFailure("modules/protocols/lib/probe.ts", "module-seams(no-process-outside-runner)");
    await allowed();
  });
});

describe("tsrs strict typechecking", () => {
  it("enforces noUncheckedIndexedAccess and isolatedDeclarations", async () => {
    const [uncheckedIndex, missingReturnType, good] = await Promise.all([
      typecheckSandbox({
        "modules/config/lib/bad.ts":
          "export function first(items: readonly string[]): string { return items[0]; }\n",
      }),
      typecheckSandbox({
        "modules/config/lib/bad.ts": "export function double(n: number) { return n * 2; }\n",
      }),
      typecheckSandbox({
        "modules/config/lib/good.ts": [
          "export function first(items: readonly string[]): string | undefined { return items[0]; }",
          "export function double(n: number): number { return n * 2; }",
          "",
        ].join("\n"),
      }),
    ]);

    expect(uncheckedIndex.exitCode).not.toBe(0);
    expect(uncheckedIndex.output).toContain("TS2322");
    expect(missingReturnType.exitCode).not.toBe(0);
    expect(missingReturnType.output).toContain("isolatedDeclarations");
    expect(good.exitCode).toBe(0);
  });
});
