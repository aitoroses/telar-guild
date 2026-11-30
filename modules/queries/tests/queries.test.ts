import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  ACK_MEASURE_CATALOG,
  MeasureCatalogEntrySchema,
  MeasureRowSchema,
  VITAL_SIGN_CATALOG,
  VitalSignCatalogEntrySchema,
  ackMeasures,
  defineMeasureCatalog,
  defineVitalSignCatalog,
  renderMeasuresReference,
  type MeasureCatalogEntry,
  type VitalSignCatalogEntry,
} from "../index.ts";

describe("MeasureCatalogEntry and defineMeasureCatalog", () => {
  it("accepts T9 ACK_MEASURE_CATALOG shape and enforces kind and uniqueness invariants", () => {
    const ackCatalog = [
      {
        name: "time-to-read",
        unit: "ms",
        kind: "duration",
        aggregations: ["count", "p50", "p90", "max"],
      },
      {
        name: "time-to-ack",
        unit: "ms",
        kind: "duration",
        aggregations: ["count", "p50", "p90", "max"],
      },
    ] as const satisfies readonly MeasureCatalogEntry[];

    expect(defineMeasureCatalog(ackCatalog)).toEqual(ackCatalog);
    expect(ACK_MEASURE_CATALOG).toEqual(ackCatalog);
    expect(ackMeasures.name).toBe("ack-measures");
    expect(Schema.decodeUnknownSync(MeasureCatalogEntrySchema)(ackCatalog[0])).toEqual(
      ackCatalog[0],
    );
    expect(() =>
      defineMeasureCatalog([
        { name: "dup-m", unit: "ms", kind: "duration", aggregations: ["p50"] },
        { name: "dup-m", unit: "ms", kind: "duration", aggregations: ["max"] },
      ]),
    ).toThrow(/duplicate/i);
    expect(() =>
      defineMeasureCatalog([
        { name: "dup-agg", unit: "count", kind: "counter", aggregations: ["sum", "sum"] },
      ]),
    ).toThrow(/duplicate/i);
    expect(() =>
      defineMeasureCatalog([
        { name: "Bad_Name", unit: "ms", kind: "duration", aggregations: ["p50"] },
      ]),
    ).toThrow();

    // @ts-expect-error gauge measures exclude sum aggregation
    const badGauge: MeasureCatalogEntry = {
      name: "accuracy",
      unit: "ratio",
      kind: "gauge",
      aggregations: ["sum"],
    };
    const emptyAgg: MeasureCatalogEntry = {
      name: "empty",
      unit: "count",
      kind: "counter",
      // @ts-expect-error aggregations must be non-empty
      aggregations: [],
    };
    expect([badGauge.kind, emptyAgg.kind]).toEqual(["gauge", "counter"]);
  });
});

describe("VITAL_SIGN_CATALOG, MeasureRowSchema and vital-signs queries", () => {
  it("declares all 16 vital-sign measures with ready vs not-ready invariants", () => {
    const readyNames = VITAL_SIGN_CATALOG.filter((e) => e.ready).map((e) => e.name);
    const notReadyNames = VITAL_SIGN_CATALOG.filter((e) => !e.ready).map((e) => e.name);

    expect(readyNames).toEqual([
      "first-pass-rate",
      "reopen-rate",
      "estimate-ratio",
      "lines-pruned",
      "order-to-seen",
      "seen-share",
      "wait-by-role",
      "time-to-read",
      "time-to-ack",
      "user-touches",
      "review-rounds",
    ]);
    expect(notReadyNames).toEqual([
      "escaped-defects",
      "measures-regressed",
      "distance-to-ideal",
      "usd",
      "tokens-in",
      "tokens-out",
      "tokens-cache-read",
      "tokens-cache-write",
      "idle-wakes",
      "ci-duration",
    ]);
    for (const entry of VITAL_SIGN_CATALOG) {
      expect(Schema.decodeUnknownSync(VitalSignCatalogEntrySchema)(entry)).toEqual(entry);
    }

    expect(() =>
      defineVitalSignCatalog([
        {
          name: "ci-duration",
          family: "costs",
          description: "CI",
          unit: "ms",
          kind: "duration",
          aggregations: ["p50"],
          readFrom: "evidence",
          configLever: "ci",
          ready: false,
          notReadyReason: "",
        },
      ]),
    ).toThrow();

    // @ts-expect-error not-ready entries require notReadyReason
    const missingReason: VitalSignCatalogEntry = {
      name: "ci-duration",
      family: "costs",
      description: "CI",
      unit: "ms",
      kind: "duration",
      aggregations: ["p50"],
      readFrom: "evidence",
      configLever: "ci",
      ready: false,
    };
    expect(missingReason.ready).toBe(false);
  });

  it("decodes MeasureRow with nullable dimensions and rejects non-finite values", () => {
    const decode = Schema.decodeUnknownSync(MeasureRowSchema);
    const row = {
      measure: "estimate-ratio",
      value: 2.25,
      at: 1767225600000,
      case: "c-000001",
      project: "alpha",
      repo: "alpha-svc",
      role: "builder",
      seat: "s-000001",
      model: null,
      account: null,
      runtime: null,
      specVersion: "a".repeat(64),
    };
    expect(decode(row)).toEqual(row);
    expect(decode({ ...row, value: null, role: null, seat: null })).toEqual({
      ...row,
      value: null,
      role: null,
      seat: null,
    });
    expect(() => decode({ ...row, value: Number.NaN })).toThrow();
    expect(() => decode({ ...row, measure: "unknown-measure" })).toThrow();
  });

  it("renders docs/reference/measures.md sections from the catalog", () => {
    const rendered = renderMeasuresReference();
    expect(rendered).toContain("telar show vital-signs");
    expect(rendered).toContain("## Row shape");
    expect(rendered).toContain("## Ready measures");
    expect(rendered).toContain("## Not ready yet");
    expect(rendered).toContain("`runtime`");
  });
});
