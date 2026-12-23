import { describe, expect, it } from "vitest";
import { analyzeSources, checkArch, parseArchBaseline } from "../lint/check-arch.ts";

function repeatStatements(count: number): string {
  return Array.from({ length: count }, (_, i) => `  const v${String(i)} = ${String(i)};`).join(
    "\n",
  );
}

describe("lint/check-arch: function-size and dead-exports shrink-only ratchets", () => {
  it("flags new long functions, ignores comments and blank lines, and enforces shrink-only ceilings", () => {
    const longFn = [
      "export function big(): number {",
      "// comment line should not count",
      "",
      repeatStatements(12),
      "  return v0;",
      "}",
    ].join("\n");
    const sources = {
      "modules/demo/index.ts": 'export { big } from "./lib/big.ts";\n',
      "modules/demo/lib/big.ts": longFn,
      "installation/entry.ts": 'import { big } from "../modules/demo/index.ts";\nvoid big;\n',
    };

    const snap = analyzeSources(sources, 10);
    expect(snap.functionsOverLimit).toEqual({ "modules/demo/lib/big.ts::big": 15 });
    expect(snap.deadExports).toEqual([]);

    const empty = parseArchBaseline({
      maxFunctionLines: 10,
      functionCeilings: {},
      deadExports: [],
    });
    expect(checkArch({ snapshot: snap, baseline: empty }).map((f) => f.kind)).toEqual([
      "function-size",
    ]);

    const grandfathered = parseArchBaseline({
      maxFunctionLines: 10,
      functionCeilings: { "modules/demo/lib/big.ts::big": 15 },
      deadExports: [],
    });
    expect(checkArch({ snapshot: snap, baseline: grandfathered })).toEqual([]);

    const grown = analyzeSources(
      {
        ...sources,
        "modules/demo/lib/big.ts": longFn.replace("return v0;", "const extra = 1;\n  return v0;"),
      },
      10,
    );
    expect(
      checkArch({ snapshot: grown, baseline: grandfathered }).some((f) =>
        f.message.includes("grew to 16"),
      ),
    ).toBe(true);

    const raised = parseArchBaseline({
      maxFunctionLines: 10,
      functionCeilings: { "modules/demo/lib/big.ts::big": 16 },
      deadExports: [],
    });
    expect(
      checkArch({
        snapshot: grown,
        baseline: raised,
        previousBaseline: grandfathered,
      }).some((f) => f.message.includes("cannot raise function ceiling")),
    ).toBe(true);

    const shrank = analyzeSources(
      {
        ...sources,
        "modules/demo/lib/big.ts": [
          "export function big(): number {",
          repeatStatements(9),
          "  return v0;",
          "}",
        ].join("\n"),
      },
      10,
    );
    expect(
      checkArch({ snapshot: shrank, baseline: grandfathered }).some((f) =>
        f.message.includes("shrank from 15 to 12"),
      ),
    ).toBe(true);
  });

  it("flags dead exports on module surfaces and lib files while tracking namespace member usage", () => {
    const sources = {
      "modules/demo/index.ts": 'export { used, unused, viaNs } from "./lib/api.ts";\n',
      "modules/demo/lib/api.ts": [
        "export const used = 1;",
        "export const unused = 2;",
        "export const viaNs = 3;",
        "export const orphanInternal = 4;",
      ].join("\n"),
      "installation/entry.ts": [
        'import { used } from "../modules/demo/index.ts";',
        'import * as ns from "../modules/demo/index.ts";',
        "void used;",
        "void ns.viaNs;",
      ].join("\n"),
    };

    const snap = analyzeSources(sources, 100);
    expect(snap.deadExports).toEqual([
      "modules/demo/index.ts::unused",
      "modules/demo/lib/api.ts::orphanInternal",
    ]);

    const empty = parseArchBaseline({
      maxFunctionLines: 100,
      functionCeilings: {},
      deadExports: [],
    });
    expect(checkArch({ snapshot: snap, baseline: empty })).toHaveLength(2);

    const baselined = parseArchBaseline({
      maxFunctionLines: 100,
      functionCeilings: {},
      deadExports: snap.deadExports,
    });
    expect(checkArch({ snapshot: snap, baseline: baselined })).toEqual([]);
    expect(
      checkArch({
        snapshot: snap,
        baseline: baselined,
        previousBaseline: empty,
      }).some((f) => f.message.includes("cannot grandfather new dead export")),
    ).toBe(true);
  });
});

describe("lint/check-arch: global Date in production modules", () => {
  const empty = parseArchBaseline({ maxFunctionLines: 100, functionCeilings: {}, deadExports: [] });
  const report = (sources: Record<string, string>): readonly string[] =>
    checkArch({ snapshot: analyzeSources(sources, 100), baseline: empty })
      .filter((f) => f.kind === "global-date")
      .map((f) => f.target);

  it("names file and line for every direct runtime use", () => {
    const src = [
      "// Date in a comment",
      'export const a = Date.parse("x");',
      "export const b = Date();",
      "export const c = new Date(0);",
      'export const d = Date["now"]();',
      "export const e = (globalThis as { x?: number }).x ?? Date?.now();",
      "export const f = Date;",
      "export const g = { Date };",
    ].join("\n");
    expect(report({ "modules/world/observers/control.ts": src })).toEqual([
      "modules/world/observers/control.ts:2",
      "modules/world/observers/control.ts:3",
      "modules/world/observers/control.ts:4",
      "modules/world/observers/control.ts:5",
      "modules/world/observers/control.ts:6",
      "modules/world/observers/control.ts:7",
      "modules/world/observers/control.ts:8",
    ]);
  });

  it("ignores properties, keys, types, text, bindings, parseIsoMs, tests and scenarios", () => {
    const clean = [
      'import { parseIsoMs } from "../iso-time.ts";',
      "type T = Date;",
      "export const s: Date | undefined = undefined;",
      'export const t = "Date.parse(x)";',
      "export const o = { Date: 1, x: obj.Date.parse };",
      "export const p = parseIsoMs;",
      "export function f(Date: { parse(v: string): number }) { return Date.parse(`x`); }",
    ].join("\n");
    const shadowed = ['import { Date } from "./d.ts";', "export const n = Date.now();"].join("\n");
    const mixed = [
      "export function f(Date: { now(): number }) { return Date.now(); }",
      "export const g = Date.now();",
    ].join("\n");
    const use = "export const a = Date.parse(`x`);";
    expect(
      report({
        "modules/world/observers/clean.ts": clean,
        "modules/world/observers/shadowed.ts": shadowed,
        "modules/world/tests/clock.ts": use,
        "modules/scenarios/x.ts": use,
      }),
    ).toEqual([]);
    expect(report({ "modules/world/observers/mixed.ts": mixed })).toEqual([
      "modules/world/observers/mixed.ts:2",
    ]);
  });

  it("treats ambient declarations as unbound, export aliases as names and var as function-scoped", () => {
    const f = "modules/world/observers/control.ts";
    expect(
      report({
        [f]: [
          "declare const Date: { parse(value: string): number };",
          "export function readClock(value: string) { return Date.parse(value); }",
        ].join("\n"),
      }),
    ).toEqual([`${f}:2`]);
    expect(report({ [f]: 'export type * as Date from "../iso-time.ts";' })).toEqual([]);
    expect(
      report({
        [f]: [
          "export function local(flag: boolean) {",
          "  if (flag) { var Date = { now: () => 1 }; }",
          "  return Date?.now();",
          "}",
        ].join("\n"),
      }),
    ).toEqual([]);
  });
});
