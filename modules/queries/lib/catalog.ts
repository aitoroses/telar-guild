import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { defineQuery, QueryError, type Query } from "telar/spec";
import { GuildRoleSchema } from "../../primitives/index.ts";

const MEASURE_NAME_RE = /^[a-z][a-z0-9-]*$/;
const NE = Schema.NonEmptyString;

export const MeasureKindSchema: Schema.Literals<readonly ["counter", "gauge", "duration"]> =
  Schema.Literals(["counter", "gauge", "duration"]);
export type MeasureKind = typeof MeasureKindSchema.Type;

export const MeasureFamilySchema: Schema.Literals<
  readonly ["works", "converges", "arrives", "costs"]
> = Schema.Literals(["works", "converges", "arrives", "costs"]);
export type MeasureFamily = typeof MeasureFamilySchema.Type;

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

export const VITAL_SIGN_MEASURE_NAMES = [
  "first-pass-rate",
  "reopen-rate",
  "estimate-ratio",
  "escaped-defects",
  "lines-pruned",
  "measures-regressed",
  "distance-to-ideal",
  "order-to-seen",
  "seen-share",
  "wait-by-role",
  "time-to-read",
  "time-to-ack",
  "user-touches",
  "usd",
  "tokens-in",
  "tokens-out",
  "tokens-cache-read",
  "tokens-cache-write",
  "review-rounds",
  "idle-wakes",
  "ci-duration",
] as const;

export const VitalSignMeasureNameSchema: Schema.Literals<typeof VITAL_SIGN_MEASURE_NAMES> =
  Schema.Literals(VITAL_SIGN_MEASURE_NAMES);
export type VitalSignMeasureName = typeof VitalSignMeasureNameSchema.Type;

export type VitalSignReadiness =
  | { readonly ready: true; readonly query: string }
  | { readonly ready: false; readonly notReadyReason: string };

export type VitalSignCatalogEntry = MeasureCatalogEntry &
  VitalSignReadiness & {
    readonly name: VitalSignMeasureName;
    readonly family: MeasureFamily;
    readonly description: string;
    readonly readFrom: string;
    readonly configLever: string;
  };

const CatalogNameSchema = Schema.String.pipe(Schema.check(Schema.isPattern(MEASURE_NAME_RE)));

export const MeasureCatalogEntrySchema: Schema.Decoder<MeasureCatalogEntry> = Schema.Union([
  Schema.Struct({
    name: CatalogNameSchema,
    unit: NE,
    kind: Schema.Literal("counter"),
    aggregations: Schema.NonEmptyArray(CounterAggregationSchema),
  }),
  Schema.Struct({
    name: CatalogNameSchema,
    unit: NE,
    kind: Schema.Literal("gauge"),
    aggregations: Schema.NonEmptyArray(GaugeAggregationSchema),
  }),
  Schema.Struct({
    name: CatalogNameSchema,
    unit: NE,
    kind: Schema.Literal("duration"),
    aggregations: Schema.NonEmptyArray(DurationAggregationSchema),
  }),
]);

export const MeasureRowSchema: Schema.Struct<{
  readonly measure: typeof VitalSignMeasureNameSchema;
  readonly value: Schema.NullOr<typeof Schema.Finite>;
  readonly at: typeof Schema.Int;
  readonly case: typeof Schema.NonEmptyString;
  readonly project: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly repo: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly role: Schema.NullOr<typeof GuildRoleSchema>;
  readonly seat: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly model: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly account: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly runtime: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly specVersion: typeof Schema.NonEmptyString;
}> = Schema.Struct({
  measure: VitalSignMeasureNameSchema,
  value: Schema.NullOr(Schema.Finite),
  at: Schema.Int,
  case: NE,
  project: Schema.NullOr(NE),
  repo: Schema.NullOr(NE),
  role: Schema.NullOr(GuildRoleSchema),
  seat: Schema.NullOr(NE),
  model: Schema.NullOr(NE),
  account: Schema.NullOr(NE),
  runtime: Schema.NullOr(NE),
  specVersion: NE,
});
export type MeasureRow = typeof MeasureRowSchema.Type;

function validateCatalogEntries<T extends MeasureCatalogEntry>(
  entries: readonly T[],
  decode: (
    value: unknown,
    opts: { readonly onExcessProperty: "error" },
  ) => Result.Result<T, Schema.SchemaError>,
  label: string,
): readonly T[] {
  const seen = new Set<string>();
  for (let i = 0; i < entries.length; i += 1) {
    const decoded = decode(entries[i], { onExcessProperty: "error" });
    if (Result.isFailure(decoded)) {
      throw new QueryError(
        "INVALID_QUERY",
        `Invalid ${label} entry at index ${i}: ${decoded.failure.message}`,
      );
    }
    const entry = decoded.success;
    if (seen.has(entry.name)) {
      throw new QueryError("INVALID_QUERY", `Duplicate ${label} name "${entry.name}"`);
    }
    seen.add(entry.name);
    if (new Set(entry.aggregations).size !== entry.aggregations.length) {
      throw new QueryError("INVALID_QUERY", `Duplicate aggregation on measure "${entry.name}"`);
    }
  }
  return entries;
}

const decodeCatalogEntry = Schema.decodeUnknownResult(MeasureCatalogEntrySchema);

export function defineMeasureCatalog<const T extends readonly MeasureCatalogEntry[]>(
  entries: T,
): T {
  validateCatalogEntries(entries, decodeCatalogEntry, "measure catalog");
  return entries;
}

const vitalSignBase = <
  const K extends MeasureKind,
  A extends typeof CounterAggregationSchema | typeof GaugeAggregationSchema,
>(
  kind: K,
  aggregations: A,
) => ({
  name: VitalSignMeasureNameSchema,
  family: MeasureFamilySchema,
  description: NE,
  unit: NE,
  kind: Schema.Literal(kind),
  aggregations: Schema.NonEmptyArray(aggregations),
  readFrom: NE,
  configLever: NE,
});

export const VitalSignCatalogEntrySchema: Schema.Decoder<VitalSignCatalogEntry> = Schema.Union([
  Schema.Struct({
    ...vitalSignBase("counter", CounterAggregationSchema),
    ready: Schema.Literal(true),
    query: CatalogNameSchema,
  }),
  Schema.Struct({
    ...vitalSignBase("counter", CounterAggregationSchema),
    ready: Schema.Literal(false),
    notReadyReason: NE,
  }),
  Schema.Struct({
    ...vitalSignBase("gauge", GaugeAggregationSchema),
    ready: Schema.Literal(true),
    query: CatalogNameSchema,
  }),
  Schema.Struct({
    ...vitalSignBase("gauge", GaugeAggregationSchema),
    ready: Schema.Literal(false),
    notReadyReason: NE,
  }),
  Schema.Struct({
    ...vitalSignBase("duration", DurationAggregationSchema),
    ready: Schema.Literal(true),
    query: CatalogNameSchema,
  }),
  Schema.Struct({
    ...vitalSignBase("duration", DurationAggregationSchema),
    ready: Schema.Literal(false),
    notReadyReason: NE,
  }),
]);

const decodeVitalSignEntry = Schema.decodeUnknownResult(VitalSignCatalogEntrySchema);

export function defineVitalSignCatalog<const T extends readonly VitalSignCatalogEntry[]>(
  entries: T,
): T {
  validateCatalogEntries(entries, decodeVitalSignEntry, "vital-sign catalog");
  return entries;
}

type KindSpec =
  | {
      readonly kind: "counter";
      readonly aggregations: readonly [CounterAggregation, ...CounterAggregation[]];
    }
  | {
      readonly kind: "gauge";
      readonly aggregations: readonly [GaugeAggregation, ...GaugeAggregation[]];
    }
  | {
      readonly kind: "duration";
      readonly aggregations: readonly [DurationAggregation, ...DurationAggregation[]];
    };

const readyEntry = (
  family: MeasureFamily,
  name: VitalSignMeasureName,
  unit: string,
  spec: KindSpec,
  description: string,
  readFrom: string,
  configLever: string,
  query: string = name,
): VitalSignCatalogEntry => ({
  ...spec,
  name,
  family,
  unit,
  description,
  readFrom,
  configLever,
  ready: true,
  query,
});

const waitingEntry = (
  family: MeasureFamily,
  name: VitalSignMeasureName,
  unit: string,
  spec: KindSpec,
  description: string,
  readFrom: string,
  configLever: string,
  notReadyReason: string,
): VitalSignCatalogEntry => ({
  ...spec,
  name,
  family,
  unit,
  description,
  readFrom,
  configLever,
  ready: false,
  notReadyReason,
});

const G_AVG: KindSpec = { kind: "gauge", aggregations: ["avg"] };
const G_P50_P90: KindSpec = { kind: "gauge", aggregations: ["p50", "p90"] };
const G_LAST: KindSpec = { kind: "gauge", aggregations: ["last"] };
const C_SUM: KindSpec = { kind: "counter", aggregations: ["sum"] };
const D_P50: KindSpec = { kind: "duration", aggregations: ["p50"] };
const D_P50_P90: KindSpec = { kind: "duration", aggregations: ["p50", "p90"] };
const D_P50_MAX: KindSpec = { kind: "duration", aggregations: ["p50", "max"] };
const COST_WAIT = "needs telar F1 seat labels and F2 work-recorded";
const COST_FROM = "`work-recorded` readings attributed to cases";
const COST_LEVER = "`seating.roles.<r>`, `accounts`";

export const VITAL_SIGN_CATALOG: readonly VitalSignCatalogEntry[] = defineVitalSignCatalog([
  readyEntry(
    "works",
    "first-pass-rate",
    "ratio",
    G_AVG,
    "First result reading round accepted without reopen",
    "reading child cases and their verdict",
    "`seating.roles.<r>`, protocol limits",
  ),
  readyEntry(
    "works",
    "reopen-rate",
    "ratio",
    G_AVG,
    "Share of reading exits sent back to building",
    "`step-taken` reading to building or merging",
    "`seating.roles.<r>`, `maxReopenRounds`",
  ),
  readyEntry(
    "works",
    "estimate-ratio",
    "ratio",
    G_P50_P90,
    "First built changedLines over the latest design estimatedLines",
    "`outcome-design` and `outcome-build-result` answers",
    "`seating.roles.builder`, size limits",
  ),
  waitingEntry(
    "works",
    "escaped-defects",
    "count",
    C_SUM,
    "Defect cases naming a closed outcome they escaped",
    "defect case referencing a closed outcome",
    "`seating.roles.<r>`, review and proof settings",
    "needs a guild field on defect cases naming the closed outcome it escaped",
  ),
  readyEntry(
    "converges",
    "lines-pruned",
    "lines",
    C_SUM,
    "Lines removed by each outcome's latest build result",
    "`removedLines` in `outcome-build-result` answers",
    "`seating.roles.builder`, order subtraction",
  ),
  waitingEntry(
    "converges",
    "measures-regressed",
    "count",
    C_SUM,
    "Count of health measures that regressed after an outcome",
    "`health.no-regression` readings before and after",
    "`repos.<id>.measureCommand`",
    "needs telar F3 observer evidence on health.no-regression",
  ),
  waitingEntry(
    "converges",
    "distance-to-ideal",
    "score",
    G_LAST,
    "Score of open violations against the repo's ideal",
    "repo ideal measures as observer readings",
    "`repos.<id>.measureCommand`, `idealPath`",
    "needs telar F3 observer evidence and guild#14 ideal measures",
  ),
  readyEntry(
    "arrives",
    "order-to-seen",
    "ms",
    D_P50_P90,
    "Elapsed time from outcome case-opened to step-taken into seen",
    "`case-opened` to `step-taken` into `seen`",
    "`projects.<id>` production check, `seating.roles.<r>`",
  ),
  readyEntry(
    "arrives",
    "seen-share",
    "ratio",
    G_AVG,
    "Share of closed outcomes that reached seen",
    "closed outcomes reaching `step-taken` into `seen`",
    "`projects.<id>` production check (`Endpoint`, `LogQuery`)",
  ),
  readyEntry(
    "arrives",
    "wait-by-role",
    "ms",
    D_P50_MAX,
    "Elapsed time from a case's turn to the seat's answer",
    "prior `step-taken` or `case-opened` to `answer-recorded` by role",
    "`seating.roles.<r>`",
  ),
  readyEntry(
    "arrives",
    "time-to-read",
    "ms",
    D_P50_P90,
    "Elapsed time from first message delivery to first message-read",
    "`message-delivered` to `message-read` (`ack-measures`)",
    "ack policy (`within`, `onMiss`), `seating.roles.<r>`",
    "ack-measures",
  ),
  readyEntry(
    "arrives",
    "time-to-ack",
    "ms",
    D_P50_P90,
    "Elapsed time from first message delivery to first message-acked",
    "`message-delivered` to `message-acked` (`ack-measures`)",
    "ack policy (`within`, `onMiss`), `seating.roles.<r>`",
    "ack-measures",
  ),
  readyEntry(
    "arrives",
    "user-touches",
    "count",
    C_SUM,
    "User answers, messages and acks in each outcome's case tree",
    "user `answer-recorded`, `message-recorded` and `message-acked` in outcome tree",
    "protocol limits and authorization classes",
  ),
  waitingEntry(
    "costs",
    "usd",
    "usd",
    C_SUM,
    "Spend in USD attributed per outcome, model and account",
    COST_FROM,
    COST_LEVER,
    COST_WAIT,
  ),
  waitingEntry(
    "costs",
    "tokens-in",
    "tokens",
    C_SUM,
    "Input tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVER,
    COST_WAIT,
  ),
  waitingEntry(
    "costs",
    "tokens-out",
    "tokens",
    C_SUM,
    "Output tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVER,
    COST_WAIT,
  ),
  waitingEntry(
    "costs",
    "tokens-cache-read",
    "tokens",
    C_SUM,
    "Cache-read tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVER,
    COST_WAIT,
  ),
  waitingEntry(
    "costs",
    "tokens-cache-write",
    "tokens",
    C_SUM,
    "Cache-write tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVER,
    COST_WAIT,
  ),
  readyEntry(
    "costs",
    "review-rounds",
    "count",
    C_SUM,
    "Distinct reading rounds opened per outcome",
    "reading child cases grouped by round",
    "`seating.roles.<r>`, `maxReopenRounds`",
  ),
  waitingEntry(
    "costs",
    "idle-wakes",
    "count",
    C_SUM,
    "Runner turns with no trail act recorded in their window",
    "`work-recorded` with no act in its window",
    "`seating.roles.<r>`, `pollIntervalMs`",
    "needs telar F2 work-recorded",
  ),
  waitingEntry(
    "costs",
    "ci-duration",
    "ms",
    D_P50,
    "CI and feedback-loop duration reported by observers",
    "`durationMs` in `check-observed` observer evidence",
    "`repos.<id>.ci.requiredChecks`",
    "needs telar F3 observer evidence durationMs",
  ),
]);

export const compactSql = (sql: string): string => sql.replaceAll(/\s+/g, " ").trim();

export const TRAIL_DIMENSION_CTES: string = compactSql(`
  seats AS (
    SELECT seat_id, role, model, account, runtime FROM (
      SELECT json_extract(s.payload, '$.seat_id') AS seat_id,
             json_extract(s.payload, '$.role') AS role,
             json_extract(s.payload, '$.labels.model') AS model,
             json_extract(s.payload, '$.labels.account') AS account,
             json_extract(s.payload, '$.labels.runtime') AS runtime,
             ROW_NUMBER() OVER (PARTITION BY json_extract(s.payload, '$.seat_id') ORDER BY s.seq DESC) AS rn
      FROM facts s WHERE s.kind = 'seat-bound'
    ) WHERE rn = 1
  ),
  case_own AS (
    SELECT o.case_id, o.at_ms AS opened_at, o.spec_version AS opened_spec,
           json_extract(o.payload, '$.protocol') AS protocol,
           json_extract(o.payload, '$.parent') AS parent_id,
           json_extract(o.payload, '$.data.project') AS project,
           COALESCE(
             (SELECT json_extract(r.payload, '$.value') FROM facts r
              WHERE r.case_id = o.case_id AND r.kind = 'case-data-recorded'
                AND json_extract(r.payload, '$.field') = 'repo'
              ORDER BY r.seq DESC LIMIT 1),
             json_extract(o.payload, '$.data.repo')
           ) AS repo
    FROM facts o WHERE o.kind = 'case-opened'
  ),
  case_lineage(case_id, ancestor_id, depth, project, repo) AS (
    SELECT case_id, parent_id, 0, project, repo FROM case_own
    UNION ALL
    SELECT cl.case_id, p.parent_id, cl.depth + 1, COALESCE(cl.project, p.project), COALESCE(cl.repo, p.repo)
    FROM case_lineage cl JOIN case_own p ON p.case_id = cl.ancestor_id WHERE cl.depth < 16
  ),
  case_dims AS (
    SELECT case_id, project, repo FROM (
      SELECT case_id, project, repo, ROW_NUMBER() OVER (PARTITION BY case_id ORDER BY depth DESC) AS rn
      FROM case_lineage
    ) WHERE rn = 1
  ),
  case_outcome(case_id, outcome_id, depth) AS (
    SELECT case_id, case_id, 0 FROM case_own WHERE protocol = 'outcome'
    UNION ALL
    SELECT c.case_id, co.outcome_id, co.depth + 1
    FROM case_own c JOIN case_outcome co ON c.parent_id = co.case_id
    WHERE c.protocol != 'outcome' AND co.depth < 16
  )
`);

const MEASURE_ROW_STANDARD_SCHEMA = Schema.toStandardSchemaV1(MeasureRowSchema);

export function defineMeasureQuery(name: string, sql: string): Query<MeasureRow> {
  return defineQuery({ name, row: MEASURE_ROW_STANDARD_SCHEMA, sql: compactSql(sql) });
}

export function combineMeasureQueries(
  name: string,
  queries: readonly Query<MeasureRow>[],
): Query<MeasureRow> {
  const sql = `${queries.map((q) => `SELECT * FROM (${q.sql})`).join(" UNION ALL ")} ORDER BY measure, at, "case", role, seat, value`;
  return defineMeasureQuery(name, sql);
}

const FAMILY_LABELS: Readonly<Record<MeasureFamily, string>> = {
  works: "Works",
  converges: "Converges",
  arrives: "Arrives",
  costs: "Costs little",
};

const ROW_SHAPE_FIELDS: readonly (readonly [string, string, string])[] = [
  ["`measure`", "string", "Catalog measure name (`[a-z][a-z0-9-]*`)"],
  ["`value`", "number \\| null", "Measured value in the catalog unit; `null` means n/a, never 0"],
  ["`at`", "integer", "Engine clock timestamp in Unix milliseconds"],
  ["`case`", "string", "Case id the row belongs to"],
  ["`project`", "string \\| null", "Project id from the case or its enclosing outcome"],
  ["`repo`", "string \\| null", "Repository id from case data or its enclosing outcome"],
  ["`role`", "string \\| null", "Guild role that acted, or `null` for outcome-wide rows"],
  ["`seat`", "string \\| null", "Seat id that acted, or `null` when no single seat owns the row"],
  ["`model`", "string \\| null", "Seat `model` label from `seat-bound`; `null` until telar F1"],
  ["`account`", "string \\| null", "Seat `account` label from `seat-bound`; `null` until telar F1"],
  ["`runtime`", "string \\| null", "Seat `runtime` label from `seat-bound`; `null` until telar F1"],
  ["`specVersion`", "string", "SHA-256 `spec_version` of the fact that produced the row"],
];

function formatMarkdownTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): readonly string[] {
  const widths = headers.map((header, i) =>
    Math.max(3, header.length, ...rows.map((row) => (row[i] ?? "").length)),
  );
  const formatRow = (cells: readonly string[]): string =>
    `| ${cells.map((cell, i) => cell.padEnd(widths[i] ?? 3)).join(" | ")} |`;
  return [
    formatRow(headers),
    `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`,
    ...rows.map(formatRow),
  ];
}

export function renderMeasuresReference(
  catalog: readonly VitalSignCatalogEntry[] = VITAL_SIGN_CATALOG,
): string {
  const ready = catalog.filter((entry) => entry.ready);
  const notReady = catalog.filter((entry) => !entry.ready);
  return [
    "<!-- Generated from modules/queries/lib/catalog.ts by scripts/build-measures-doc.sh. Do not edit by hand. -->",
    "",
    "# Vital-sign measures",
    "",
    "Every vital sign is a named read-only SQL query over `telar.trail/1` decoded with `MeasureRowSchema` ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md), [ADR 0021](../adr/0021-vital-signs-are-named-queries-one-family-per-goal.md), [ADR 0065](../adr/0065-guild-declares-queries-and-telar-runs-them.md)).",
    "",
    "Run all ready vital signs together from a team configuration directory:",
    "",
    "```sh",
    "telar show vital-signs",
    "```",
    "",
    "Run one measure query on its own with `telar show <query>` (for example `telar show wait-by-role` or `telar show ack-measures`).",
    "",
    "## Row shape",
    "",
    "Every vital-signs row has the same twelve columns. Unknown dimensions are `null`, never guessed or coerced to zero.",
    "",
    ...formatMarkdownTable(["Field", "Type", "Source"], ROW_SHAPE_FIELDS),
    "",
    "## Ready measures",
    "",
    ...formatMarkdownTable(
      ["Family", "Measure", "Unit", "Kind", "Aggregations", "Read from", "Config lever", "Query"],
      ready.map((e) => [
        FAMILY_LABELS[e.family],
        `\`${e.name}\``,
        e.unit,
        e.kind,
        e.aggregations.join(", "),
        e.readFrom,
        e.configLever,
        `\`${e.query}\``,
      ]),
    ),
    "",
    "## Not ready yet",
    "",
    ...formatMarkdownTable(
      [
        "Family",
        "Measure",
        "Unit",
        "Kind",
        "Aggregations",
        "Read from",
        "Config lever",
        "Waiting on",
      ],
      notReady.map((e) => [
        FAMILY_LABELS[e.family],
        `\`${e.name}\``,
        e.unit,
        e.kind,
        e.aggregations.join(", "),
        e.readFrom,
        e.configLever,
        e.ready ? "" : e.notReadyReason,
      ]),
    ),
    "",
  ].join("\n");
}
