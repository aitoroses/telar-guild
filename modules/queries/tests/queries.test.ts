import * as Schema from "effect/Schema";
import type * as AST from "effect/SchemaAST";
import { admitView } from "telar/spec";
import { describe, expect, it } from "vitest";
import { GuildConfigInputSchema } from "../../config/index.ts";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import {
  ACK_MEASURE_CATALOG,
  DecisionRowSchema,
  MeasureCatalogEntrySchema,
  MeasureRowSchema,
  VITAL_SIGN_CATALOG,
  decisions,
  defineMeasureCatalog,
  renderMeasuresReference,
  vitalSigns,
  type MeasureCatalogEntry,
} from "../index.ts";

function stepAst(nodes: readonly AST.AST[], segment: string): readonly AST.AST[] {
  const isArray = segment.endsWith("[]");
  const key = isArray ? segment.slice(0, -2) : segment;
  const isRoleKey = key === "<role>";
  const next: AST.AST[] = [];
  const queue: AST.AST[] = [...nodes];

  while (queue.length > 0) {
    const cur = queue.pop();
    if (cur === undefined) continue;
    if (cur["_tag"] === "Suspend") {
      queue.push(cur.thunk());
      continue;
    }
    if (cur["_tag"] === "Union") {
      queue.push(...cur.types);
      continue;
    }
    if (cur["_tag"] !== "Objects") continue;
    if (isRoleKey) {
      const roleProps = GUILD_ROLE_NAMES.map((role) =>
        cur.propertySignatures.find((p) => p.name === role),
      );
      if (roleProps.every((p) => p !== undefined)) {
        for (const prop of roleProps) {
          if (prop !== undefined) next.push(prop.type);
        }
      }
      continue;
    }
    const prop = cur.propertySignatures.find((p) => p.name === key);
    if (prop !== undefined) next.push(prop.type);
  }

  if (!isArray) return next;
  const elems: AST.AST[] = [];
  const arrQueue: AST.AST[] = [...next];
  while (arrQueue.length > 0) {
    const cur = arrQueue.pop();
    if (cur === undefined) continue;
    if (cur["_tag"] === "Suspend") {
      arrQueue.push(cur.thunk());
      continue;
    }
    if (cur["_tag"] === "Union") {
      arrQueue.push(...cur.types);
      continue;
    }
    if (cur["_tag"] === "Arrays") {
      elems.push(...cur.elements, ...cur.rest);
    }
  }
  return elems;
}

function resolveGuildConfigPath(path: string): boolean {
  let nodes: readonly AST.AST[] = [GuildConfigInputSchema.ast];
  for (const segment of path.split(".")) {
    nodes = stepAst(nodes, segment);
    if (nodes.length === 0) return false;
  }
  return true;
}

describe("MeasureCatalogEntry, VITAL_SIGN_CATALOG and defineMeasureCatalog", () => {
  it("defines one unified catalog reused by ACK_MEASURE_CATALOG and enforces invariants", () => {
    expect(ACK_MEASURE_CATALOG.map((e) => e.name)).toEqual(["time-to-read", "time-to-ack"]);
    for (const ackEntry of ACK_MEASURE_CATALOG) {
      expect(VITAL_SIGN_CATALOG).toContain(ackEntry);
      expect(ackEntry.aggregations).toEqual(["count", "p50", "p90", "max"]);
    }
    expect(vitalSigns.name).toBe("vital-signs");
    expect(decisions.name).toBe("decisions");
    expect(admitView(vitalSigns)).toEqual([]);
    expect(admitView(decisions)).toEqual([]);
    for (const entry of VITAL_SIGN_CATALOG) {
      if (entry.ready) {
        expect(entry.query, entry.name).toBe(vitalSigns.name);
      }
    }

    const readyNames = VITAL_SIGN_CATALOG.filter((e) => e.ready).map((e) => e.name);
    const notReadyNames = VITAL_SIGN_CATALOG.filter((e) => !e.ready).map((e) => e.name);
    expect(readyNames).toEqual([
      "first-pass-rate",
      "reopen-rate",
      "estimate-ratio",
      "lines-pruned",
      "measures-regressed",
      "order-to-seen",
      "seen-share",
      "wait-by-role",
      "time-to-read",
      "time-to-ack",
      "user-touches",
      "usd",
      "tokens-input",
      "tokens-output",
      "tokens-cache-read",
      "tokens-cache-write",
      "review-rounds",
      "idle-wakes",
      "ci-duration",
    ]);
    expect(notReadyNames).toEqual(["escaped-defects", "distance-to-ideal"]);

    for (const entry of VITAL_SIGN_CATALOG) {
      expect(Schema.decodeUnknownSync(MeasureCatalogEntrySchema)(entry)).toEqual(entry);
    }

    const sample: MeasureCatalogEntry = {
      name: "dup-m",
      family: "arrives",
      unit: "ms",
      kind: "duration",
      aggregations: ["p50"],
      description: "Sample",
      readFrom: "facts",
      configLevers: [{ kind: "field", path: "seating.<role>" }],
      ready: true,
      query: "vital-signs",
    };
    expect(() => defineMeasureCatalog([sample, sample])).toThrow(/duplicate/i);
    expect(() =>
      defineMeasureCatalog([{ ...sample, name: "dup-agg", aggregations: ["p50", "p50"] }]),
    ).toThrow(/duplicate/i);
    expect(() => defineMeasureCatalog([{ ...sample, name: "Bad_Name" }])).toThrow();
    expect(() =>
      defineMeasureCatalog([
        {
          name: "ci-duration",
          family: "costs",
          description: "CI",
          unit: "ms",
          kind: "duration",
          aggregations: ["p50"],
          readFrom: "evidence",
          configLevers: [{ kind: "field", path: "projects[].repos[].ci.requiredChecks" }],
          ready: false,
          notReadyReason: "",
        },
      ]),
    ).toThrow();

    // @ts-expect-error gauge measures exclude sum aggregation
    const badGauge: MeasureCatalogEntry = {
      ...sample,
      kind: "gauge",
      aggregations: ["sum"],
    };
    const emptyAgg: MeasureCatalogEntry = {
      ...sample,
      kind: "counter",
      // @ts-expect-error aggregations must be non-empty
      aggregations: [],
    };
    // @ts-expect-error not-ready entries require notReadyReason
    const missingReason: MeasureCatalogEntry = {
      name: "ci-duration",
      family: "costs",
      description: "CI",
      unit: "ms",
      kind: "duration",
      aggregations: ["p50"],
      readFrom: "evidence",
      configLevers: [{ kind: "field", path: "projects[].repos[].ci.requiredChecks" }],
      ready: false,
    };
    expect([badGauge.kind, emptyAgg.kind, missingReason.ready]).toEqual([
      "gauge",
      "counter",
      false,
    ]);
  });

  it("resolves every catalog config lever field against GuildConfigInputSchema", () => {
    for (const entry of VITAL_SIGN_CATALOG) {
      for (const lever of entry.configLevers) {
        if (lever.kind === "field") {
          expect(resolveGuildConfigPath(lever.path), `${entry.name}: ${lever.path}`).toBe(true);
        }
      }
    }
    expect(resolveGuildConfigPath("projects[].repos[].nonexistentField")).toBe(false);
    expect(resolveGuildConfigPath("targets.first-pass-rate")).toBe(false);
  });

  it("decodes MeasureRow and DecisionRow and rejects invalid values", () => {
    const decodeMeasure = Schema.decodeUnknownSync(MeasureRowSchema);
    const sampleMeasure = {
      family: "arrives" as const,
      measure: "time-to-read" as const,
      value: 2500,
      at: 1767225600000,
      case: "c-000001",
      project: "alpha",
      repo: "alpha-svc",
      role: "lead" as const,
      seat: "s-000001",
      keyKind: "field" as const,
      key: "project=alpha",
      model: null,
      account: null,
      runtime: null,
      specVersion: "a".repeat(64),
    };
    expect(decodeMeasure(sampleMeasure)).toEqual(sampleMeasure);
    const unkeyed = { value: null, case: null, role: null, seat: null, keyKind: null, key: null };
    expect(decodeMeasure({ ...sampleMeasure, ...unkeyed })).toEqual({
      ...sampleMeasure,
      ...unkeyed,
    });
    expect(() => decodeMeasure({ ...sampleMeasure, keyKind: "scope" })).toThrow();
    expect(() => decodeMeasure({ ...sampleMeasure, value: Number.NaN })).toThrow();
    expect(() => decodeMeasure({ ...sampleMeasure, measure: "unknown-measure" })).toThrow();

    const decodeDecision = Schema.decodeUnknownSync(DecisionRowSchema);
    expect(
      decodeDecision({
        ts: 1767225600000,
        case: "c-000001",
        role: "architect",
        id: "f-000001#0",
        decision: "Use defineView",
        why: "Single view contract",
        evidence: JSON.stringify([
          { kind: "file", id: "modules/queries/index.ts", title: "Views" },
        ]),
        supersedes: null,
      }),
    ).toEqual({
      ts: 1767225600000,
      case: "c-000001",
      role: "architect",
      id: "f-000001#0",
      decision: "Use defineView",
      why: "Single view contract",
      evidence: [{ kind: "file", id: "modules/queries/index.ts", title: "Views" }],
      supersedes: null,
    });
  });

  it("renders docs/reference/measures.md sections from the catalog", () => {
    const rendered = renderMeasuresReference();
    expect(rendered).toContain("telar query vital-signs");
    expect(rendered).toContain("## Row shape");
    expect(rendered).toContain("## Ready measures");
    expect(rendered).toContain("## Not ready yet");
    expect(rendered).toContain("`tokens-input`");
    expect(rendered).toContain("`tokens-output`");
  });
});
