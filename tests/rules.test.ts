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

function lintSandbox(files: Readonly<Record<string, string>>): Promise<CommandResult> {
  return withSandbox(files, (dir) =>
    runTool(
      OXLINT_BIN,
      ["--type-aware", "--deny-warnings", "-c", OXLINT_CONFIG, ...Object.keys(files)],
      dir,
    ),
  );
}

function typecheckSandbox(files: Readonly<Record<string, string>>): Promise<CommandResult> {
  return withSandbox(files, (dir) => runTool(TSRS_BIN, ["--noEmit"], dir));
}

describe("oxlint strict bans", () => {
  it("forbids explicit any and allows unknown", async () => {
    const [bad, good] = await Promise.all([
      lintSandbox({
        "modules/config/lib/bad.ts":
          "export function read(value: any): unknown { return value; }\n",
      }),
      lintSandbox({
        "modules/config/lib/good.ts":
          "export function read(value: unknown): unknown { return value; }\n",
      }),
    ]);

    expect(bad.exitCode).not.toBe(0);
    expect(bad.output).toContain("no-explicit-any");
    expect(good.exitCode).toBe(0);
  });

  it("forbids non-null assertions and allows explicit narrowing", async () => {
    const [bad, good] = await Promise.all([
      lintSandbox({
        "modules/config/lib/bad.ts":
          "export function lengthOf(value: string | undefined): number { return value!.length; }\n",
      }),
      lintSandbox({
        "modules/config/lib/good.ts":
          "export function lengthOf(value: string | undefined): number { return value === undefined ? 0 : value.length; }\n",
      }),
    ]);

    expect(bad.exitCode).not.toBe(0);
    expect(bad.output).toContain("no-non-null-assertion");
    expect(good.exitCode).toBe(0);
  });

  it("forbids floating promises and allows awaited promises", async () => {
    const [bad, good] = await Promise.all([
      lintSandbox({
        "modules/config/lib/bad.ts": [
          "async function work(): Promise<number> { return 1; }",
          "export function start(): void { work(); }",
          "",
        ].join("\n"),
      }),
      lintSandbox({
        "modules/config/lib/good.ts": [
          "async function work(): Promise<number> { return 1; }",
          "export async function start(): Promise<number> { return await work(); }",
          "",
        ].join("\n"),
      }),
    ]);

    expect(bad.exitCode).not.toBe(0);
    expect(bad.output).toContain("no-floating-promises");
    expect(good.exitCode).toBe(0);
  });

  it("forbids default exports in source modules and allows tool config overrides", async () => {
    const [bad, good, toolConfig] = await Promise.all([
      lintSandbox({
        "modules/config/lib/bad.ts": "export default 42;\n",
      }),
      lintSandbox({
        "modules/config/lib/good.ts": "export const answer = 42;\n",
      }),
      lintSandbox({
        "vitest.config.ts":
          "const config: { readonly test: Record<string, never> } = { test: {} };\nexport default config;\n",
      }),
    ]);

    expect(bad.exitCode).not.toBe(0);
    expect(bad.output).toContain("no-default-export");
    expect(good.exitCode).toBe(0);
    expect(toolConfig.exitCode).toBe(0);
  });

  it("forbids barrel imports of effect and allows subpath imports", async () => {
    const [bad, good] = await Promise.all([
      lintSandbox({
        "modules/config/lib/bad.ts": [
          'import { Effect } from "effect";',
          "export const program: Effect.Effect<number> = Effect.succeed(1);",
          "",
        ].join("\n"),
      }),
      lintSandbox({
        "modules/config/lib/good.ts": [
          'import * as Effect from "effect/Effect";',
          "export const program: Effect.Effect<number> = Effect.succeed(1);",
          "",
        ].join("\n"),
      }),
    ]);

    expect(bad.exitCode).not.toBe(0);
    expect(bad.output).toContain("no-restricted-imports");
    expect(good.exitCode).toBe(0);
  });

  it("forbids circular imports within a module and allows acyclic imports", async () => {
    const [bad, good] = await Promise.all([
      lintSandbox({
        "modules/scenarios/lib/a.ts":
          'import { b } from "./b.ts";\nexport const a: number = b + 1;\n',
        "modules/scenarios/lib/b.ts":
          'import { a } from "./a.ts";\nexport const b: number = a + 1;\n',
      }),
      lintSandbox({
        "modules/scenarios/lib/a.ts": "export const a: number = 1;\n",
        "modules/scenarios/lib/b.ts":
          'import { a } from "./a.ts";\nexport const b: number = a + 1;\n',
      }),
    ]);

    expect(bad.exitCode).not.toBe(0);
    expect(bad.output).toContain("no-cycle");
    expect(good.exitCode, good.output).toBe(0);
  });
});

describe("module seams", () => {
  const baseFiles = {
    "modules/config/lib/internal.ts": "export const secret = 1;\n",
    "modules/config/index.ts": 'export { secret } from "./lib/internal.ts";\n',
    "modules/config/tests/fixture.ts": "export const fixture = 2;\n",
  };

  it("allows surface re-exports, intra-lib imports, cross-module surface imports, and tests using index", async () => {
    const result = await lintSandbox({
      ...baseFiles,
      "modules/config/lib/peer.ts": [
        'import { secret } from "./internal.ts";',
        "export const doubled: number = secret * 2;",
        "",
      ].join("\n"),
      "modules/protocols/lib/use.ts": [
        'import { secret } from "../../config/index.ts";',
        "export const exposed: number = secret;",
        "",
      ].join("\n"),
      "modules/config/tests/public.test.ts": [
        'import { secret } from "../index.ts";',
        'import { fixture } from "./fixture.ts";',
        "export const total: number = secret + fixture;",
        "",
      ].join("\n"),
    });

    expect(result.exitCode).toBe(0);
  });

  it("forbids cross-module deep imports into lib", async () => {
    const result = await lintSandbox({
      ...baseFiles,
      "modules/protocols/lib/bad.ts": [
        'import { secret } from "../../config/lib/internal.ts";',
        "export const leaked: number = secret;",
        "",
      ].join("\n"),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("module-seams");
  });

  it("forbids deep imports from outside modules", async () => {
    const result = await lintSandbox({
      ...baseFiles,
      "scripts/run.ts": [
        'import { secret } from "../modules/config/lib/internal.ts";',
        "export const leaked: number = secret;",
        "",
      ].join("\n"),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("module-seams");
  });

  it("forbids module tests from importing private lib directly", async () => {
    const result = await lintSandbox({
      ...baseFiles,
      "modules/config/tests/bad.test.ts": [
        'import { secret } from "../lib/internal.ts";',
        "export const leaked: number = secret;",
        "",
      ].join("\n"),
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("module-seams");
  });

  it("forbids importing from another module tests directory or from tests into lib", async () => {
    const [crossTests, libFromTests] = await Promise.all([
      lintSandbox({
        ...baseFiles,
        "modules/protocols/lib/bad.ts": [
          'import { fixture } from "../../config/tests/fixture.ts";',
          "export const leaked: number = fixture;",
          "",
        ].join("\n"),
      }),
      lintSandbox({
        ...baseFiles,
        "modules/config/lib/bad.ts": [
          'import { fixture } from "../tests/fixture.ts";',
          "export const leaked: number = fixture;",
          "",
        ].join("\n"),
      }),
    ]);

    expect(crossTests.exitCode).not.toBe(0);
    expect(crossTests.output).toContain("module-seams");
    expect(libFromTests.exitCode).not.toBe(0);
    expect(libFromTests.output).toContain("module-seams");
  });

  it("forbids deep re-exports and deep dynamic imports", async () => {
    const [reExport, dynamicImport] = await Promise.all([
      lintSandbox({
        ...baseFiles,
        "modules/protocols/index.ts": 'export { secret } from "../config/lib/internal.ts";\n',
      }),
      lintSandbox({
        ...baseFiles,
        "modules/protocols/lib/bad.ts": [
          "export async function load(): Promise<number> {",
          '  const mod = await import("../../config/lib/internal.ts");',
          "  return mod.secret;",
          "}",
          "",
        ].join("\n"),
      }),
    ]);

    expect(reExport.exitCode).not.toBe(0);
    expect(reExport.output).toContain("module-seams");
    expect(dynamicImport.exitCode).not.toBe(0);
    expect(dynamicImport.output).toContain("module-seams");
  });

  it("enforces module dependency DAG primitives <- config <- messages <- protocols <- queries <- scenarios", async () => {
    const dagFiles = {
      ...baseFiles,
      "modules/primitives/lib/base.ts": "export const base = 1;\n",
      "modules/primitives/index.ts": 'export { base } from "./lib/base.ts";\n',
      "modules/config/index.ts":
        'export { base } from "../primitives/index.ts";\nexport { secret } from "./lib/internal.ts";\n',
      "modules/messages/index.ts": 'export { secret } from "../config/index.ts";\n',
      "modules/protocols/index.ts": 'export { secret } from "../messages/index.ts";\n',
      "modules/queries/index.ts": 'export { secret } from "../protocols/index.ts";\n',
      "modules/scenarios/index.ts": 'export { secret } from "../queries/index.ts";\n',
    };
    const [
      allowed,
      primToCfg,
      cfgToMsg,
      cfgToProto,
      msgToProto,
      protoToQueries,
      protoToScen,
      queriesToScen,
    ] = await Promise.all([
      lintSandbox(dagFiles),
      lintSandbox({
        ...dagFiles,
        "modules/primitives/lib/bad.ts":
          'import { secret } from "../../config/index.ts";\nexport const x: number = secret;\n',
      }),
      lintSandbox({
        ...dagFiles,
        "modules/config/lib/bad.ts":
          'import { secret } from "../../messages/index.ts";\nexport const x: number = secret;\n',
      }),
      lintSandbox({
        ...dagFiles,
        "modules/config/lib/bad.ts":
          'import { secret } from "../../protocols/index.ts";\nexport const x: number = secret;\n',
      }),
      lintSandbox({
        ...dagFiles,
        "modules/messages/lib/bad.ts":
          'import { secret } from "../../protocols/index.ts";\nexport const x: number = secret;\n',
      }),
      lintSandbox({
        ...dagFiles,
        "modules/protocols/lib/bad.ts":
          'import { secret } from "../../queries/index.ts";\nexport const x: number = secret;\n',
      }),
      lintSandbox({
        ...dagFiles,
        "modules/protocols/lib/bad.ts":
          'import { secret } from "../../scenarios/index.ts";\nexport const x: number = secret;\n',
      }),
      lintSandbox({
        ...dagFiles,
        "modules/queries/lib/bad.ts":
          'import { secret } from "../../scenarios/index.ts";\nexport const x: number = secret;\n',
      }),
    ]);

    expect(allowed.exitCode, allowed.output).toBe(0);
    for (const bad of [
      primToCfg,
      cfgToMsg,
      cfgToProto,
      msgToProto,
      protoToQueries,
      protoToScen,
      queriesToScen,
    ]) {
      expect(bad.exitCode).not.toBe(0);
      expect(bad.output).toContain("no-reverse-dependency");
    }
  });

  it("catches inline TS import(), import type, and import { type X } across DAG and deep-import rules (F9)", async () => {
    const dagFiles = {
      ...baseFiles,
      "modules/config/lib/internal.ts": "export type Secret = number;\nexport const secret = 1;\n",
      "modules/config/index.ts": 'export { secret, type Secret } from "./lib/internal.ts";\n',
      "modules/scenarios/index.ts": "export type ScenarioId = string;\n",
    };
    const [revInline, revImportType, revInlineType, deepInline, deepImportType, deepInlineType] =
      await Promise.all([
        lintSandbox({
          ...dagFiles,
          "modules/config/probe.ts":
            'export type Probe = import("../scenarios/index.ts").ScenarioId;\n',
        }),
        lintSandbox({
          ...dagFiles,
          "modules/config/probe.ts":
            'import type { ScenarioId } from "../scenarios/index.ts";\nexport type Probe = ScenarioId;\n',
        }),
        lintSandbox({
          ...dagFiles,
          "modules/config/probe.ts":
            'import { type ScenarioId } from "../scenarios/index.ts";\nexport type Probe = ScenarioId;\n',
        }),
        lintSandbox({
          ...dagFiles,
          "modules/protocols/lib/probe.ts":
            'export type Probe = import("../../config/lib/internal.ts").Secret;\n',
        }),
        lintSandbox({
          ...dagFiles,
          "modules/protocols/lib/probe.ts":
            'import type { Secret } from "../../config/lib/internal.ts";\nexport type Probe = Secret;\n',
        }),
        lintSandbox({
          ...dagFiles,
          "modules/protocols/lib/probe.ts":
            'import { type Secret } from "../../config/lib/internal.ts";\nexport type Probe = Secret;\n',
        }),
      ]);

    for (const bad of [revInline, revImportType, revInlineType]) {
      expect(bad.exitCode).not.toBe(0);
      expect(bad.output).toContain("no-reverse-dependency");
    }
    for (const bad of [deepInline, deepImportType, deepInlineType]) {
      expect(bad.exitCode).not.toBe(0);
      expect(bad.output).toContain("no-deep-import");
    }
  });

  it("refuses non-index module surface imports and path-obfuscated lib imports", async () => {
    const [bareDir, normalizedModules, querySuffix, templateDynamic, fromRootTests] =
      await Promise.all([
        lintSandbox({
          ...baseFiles,
          "modules/protocols/lib/bad.ts": [
            'import { secret } from "../../config";',
            "export const x: number = secret;",
            "",
          ].join("\n"),
        }),
        lintSandbox({
          ...baseFiles,
          "modules/protocols/lib/bad.ts": [
            'import { secret } from "modules/config/index.ts/../lib/internal.ts";',
            "export const x: number = secret;",
            "",
          ].join("\n"),
        }),
        lintSandbox({
          ...baseFiles,
          "modules/protocols/lib/bad.ts": [
            'import { secret } from "../../config/lib/internal.ts?bypass=1";',
            "export const x: number = secret;",
            "",
          ].join("\n"),
        }),
        lintSandbox({
          ...baseFiles,
          "modules/protocols/lib/bad.ts": [
            "export async function load(): Promise<unknown> {",
            "  return await import(`../../config/lib/internal.ts`);",
            "}",
            "",
          ].join("\n"),
        }),
        lintSandbox({
          ...baseFiles,
          "tests/bypass.test.ts": [
            'import { secret } from "../modules/config/lib/internal.ts";',
            "export const x: number = secret;",
            "",
          ].join("\n"),
        }),
      ]);

    for (const bad of [bareDir, normalizedModules, querySuffix, templateDynamic, fromRootTests]) {
      expect(bad.exitCode).not.toBe(0);
      expect(bad.output).toContain("no-deep-import");
    }
  });

  it("refuses dynamic import() whose source is not a string literal and allows literal surface imports (T4 F9)", async () => {
    const [fromConst, fromTemplateExpr, fromConcat, literalSurface] = await Promise.all([
      lintSandbox({
        ...baseFiles,
        "modules/scenarios/lib/bad.ts": [
          'const specifier = "../../config/lib/internal.ts";',
          "export async function load(): Promise<unknown> {",
          "  return await import(specifier);",
          "}",
          "",
        ].join("\n"),
      }),
      lintSandbox({
        ...baseFiles,
        "modules/scenarios/lib/bad.ts": [
          'const sub = "internal.ts";',
          "export async function load(): Promise<unknown> {",
          "  return await import(`../../config/lib/${sub}`);",
          "}",
          "",
        ].join("\n"),
      }),
      lintSandbox({
        ...baseFiles,
        "modules/scenarios/lib/bad.ts": [
          "export async function load(): Promise<unknown> {",
          '  return await import("../../config/" + "index.ts");',
          "}",
          "",
        ].join("\n"),
      }),
      lintSandbox({
        ...baseFiles,
        "modules/scenarios/lib/good.ts": [
          "export async function load(): Promise<unknown> {",
          '  return await import("../../config/index.ts");',
          "}",
          "",
        ].join("\n"),
      }),
    ]);

    for (const bad of [fromConst, fromTemplateExpr, fromConcat]) {
      expect(bad.exitCode).not.toBe(0);
      expect(bad.output).toContain("no-deep-import");
    }
    expect(literalSurface.exitCode, literalSurface.output).toBe(0);
  });

  it("forbids process/OS/worker_threads imports outside modules/world/runners and tests", async () => {
    const snippet = [
      'import { execSync } from "node:child_process";',
      'import { hostname } from "node:os";',
      'import { Worker } from "node:worker_threads";',
      "export const refs: readonly unknown[] = [execSync, hostname, Worker];",
      "",
    ].join("\n");
    const [badProtocol, goodRunner, goodUnitTest, goodTestsDir] = await Promise.all([
      lintSandbox({ "modules/protocols/lib/probe.ts": snippet }),
      lintSandbox({ "modules/world/runners/probe.ts": snippet }),
      lintSandbox({ "modules/protocols/lib/probe.test.ts": snippet }),
      lintSandbox({ "modules/protocols/tests/probe.ts": snippet }),
    ]);

    expect(badProtocol.exitCode).not.toBe(0);
    expect(badProtocol.output).toContain("no-process-outside-runner");
    expect(goodRunner.exitCode, goodRunner.output).toBe(0);
    expect(goodUnitTest.exitCode, goodUnitTest.output).toBe(0);
    expect(goodTestsDir.exitCode, goodTestsDir.output).toBe(0);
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
