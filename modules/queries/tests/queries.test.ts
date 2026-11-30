import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  ACK_MEASURE_CATALOG,
  MeasureCatalogEntrySchema,
  ackMeasures,
  defineMeasureCatalog,
  type MeasureCatalogEntry,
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
