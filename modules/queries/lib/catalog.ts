import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { TrailQueryError } from "./trail.ts";

const MEASURE_NAME_RE = /^[a-z][a-z0-9-]*$/;

export const MeasureKindSchema: Schema.Literals<readonly ["counter", "gauge", "duration"]> =
  Schema.Literals(["counter", "gauge", "duration"]);
export type MeasureKind = typeof MeasureKindSchema.Type;

export const CounterAggregationSchema: Schema.Literals<
  readonly ["count", "sum", "avg", "min", "max", "p50", "p90", "p95", "p99"]
> = Schema.Literals(["count", "sum", "avg", "min", "max", "p50", "p90", "p95", "p99"]);
export type CounterAggregation = typeof CounterAggregationSchema.Type;

export const GaugeAggregationSchema: Schema.Literals<
  readonly ["count", "avg", "min", "max", "p50", "p90", "p95", "p99", "last"]
> = Schema.Literals(["count", "avg", "min", "max", "p50", "p90", "p95", "p99", "last"]);
export type GaugeAggregation = typeof GaugeAggregationSchema.Type;

export const DurationAggregationSchema: Schema.Literals<
  readonly ["count", "sum", "avg", "min", "max", "p50", "p90", "p95", "p99"]
> = Schema.Literals(["count", "sum", "avg", "min", "max", "p50", "p90", "p95", "p99"]);
export type DurationAggregation = typeof DurationAggregationSchema.Type;

export type MeasureAggregation = CounterAggregation | "last";

export type MeasureCatalogEntry =
  | {
      readonly name: string;
      readonly unit: string;
      readonly kind: "counter";
      readonly aggregations: readonly [CounterAggregation, ...CounterAggregation[]];
    }
  | {
      readonly name: string;
      readonly unit: string;
      readonly kind: "gauge";
      readonly aggregations: readonly [GaugeAggregation, ...GaugeAggregation[]];
    }
  | {
      readonly name: string;
      readonly unit: string;
      readonly kind: "duration";
      readonly aggregations: readonly [DurationAggregation, ...DurationAggregation[]];
    };

const CatalogNameSchema = Schema.String.pipe(Schema.check(Schema.isPattern(MEASURE_NAME_RE)));

export const MeasureCatalogEntrySchema: Schema.Decoder<MeasureCatalogEntry> = Schema.Union([
  Schema.Struct({
    name: CatalogNameSchema,
    unit: Schema.NonEmptyString,
    kind: Schema.Literal("counter"),
    aggregations: Schema.NonEmptyArray(CounterAggregationSchema),
  }),
  Schema.Struct({
    name: CatalogNameSchema,
    unit: Schema.NonEmptyString,
    kind: Schema.Literal("gauge"),
    aggregations: Schema.NonEmptyArray(GaugeAggregationSchema),
  }),
  Schema.Struct({
    name: CatalogNameSchema,
    unit: Schema.NonEmptyString,
    kind: Schema.Literal("duration"),
    aggregations: Schema.NonEmptyArray(DurationAggregationSchema),
  }),
]);

const decodeCatalogEntry = Schema.decodeUnknownResult(MeasureCatalogEntrySchema);

export function defineMeasureCatalog<const T extends readonly MeasureCatalogEntry[]>(
  entries: T,
): T {
  const seenNames = new Set<string>();
  for (let i = 0; i < entries.length; i += 1) {
    const raw = entries[i];
    const decoded = decodeCatalogEntry(raw, { onExcessProperty: "error" });
    if (Result.isFailure(decoded)) {
      throw new TrailQueryError(
        "INVALID_QUERY_DEF",
        `Invalid measure catalog entry at index ${i}: ${decoded.failure.message}`,
        { cause: decoded.failure },
      );
    }
    const entry = decoded.success;
    if (seenNames.has(entry.name)) {
      throw new TrailQueryError(
        "INVALID_QUERY_DEF",
        `Duplicate measure catalog name "${entry.name}"`,
      );
    }
    seenNames.add(entry.name);
    const seenAggs = new Set<string>();
    for (const agg of entry.aggregations) {
      if (seenAggs.has(agg)) {
        throw new TrailQueryError(
          "INVALID_QUERY_DEF",
          `Duplicate aggregation "${agg}" on measure "${entry.name}"`,
        );
      }
      seenAggs.add(agg);
    }
  }
  return entries;
}
