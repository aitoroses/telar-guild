import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ViewError } from "telar/spec";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";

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
  "tokens-input",
  "tokens-output",
  "tokens-cache-read",
  "tokens-cache-write",
  "review-rounds",
  "idle-wakes",
  "ci-duration",
] as const;

export const VitalSignMeasureNameSchema: Schema.Literals<typeof VITAL_SIGN_MEASURE_NAMES> =
  Schema.Literals(VITAL_SIGN_MEASURE_NAMES);
export type VitalSignMeasureName = typeof VitalSignMeasureNameSchema.Type;

export type ConfigLever =
  | { readonly kind: "field"; readonly path: string }
  | { readonly kind: "pending"; readonly note: string };

export const ConfigLeverSchema: Schema.Decoder<ConfigLever> = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("field"), path: NE }),
  Schema.Struct({ kind: Schema.Literal("pending"), note: NE }),
]);

export type MeasureReadiness =
  | { readonly ready: true; readonly query: string }
  | { readonly ready: false; readonly notReadyReason: string };

type MeasureKindSpec =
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

export type MeasureCatalogEntry = MeasureKindSpec &
  MeasureReadiness & {
    readonly name: string;
    readonly family: MeasureFamily;
    readonly unit: string;
    readonly description: string;
    readonly readFrom: string;
    readonly configLevers: readonly [ConfigLever, ...ConfigLever[]];
  };

const CatalogNameSchema = Schema.String.pipe(Schema.check(Schema.isPattern(MEASURE_NAME_RE)));

const catalogBase = <
  const K extends MeasureKind,
  A extends typeof CounterAggregationSchema | typeof GaugeAggregationSchema,
>(
  kind: K,
  aggregations: A,
) => ({
  name: CatalogNameSchema,
  family: MeasureFamilySchema,
  unit: NE,
  kind: Schema.Literal(kind),
  aggregations: Schema.NonEmptyArray(aggregations),
  description: NE,
  readFrom: NE,
  configLevers: Schema.NonEmptyArray(ConfigLeverSchema),
});

export const MeasureCatalogEntrySchema: Schema.Decoder<MeasureCatalogEntry> = Schema.Union([
  Schema.Struct({
    ...catalogBase("counter", CounterAggregationSchema),
    ready: Schema.Literal(true),
    query: CatalogNameSchema,
  }),
  Schema.Struct({
    ...catalogBase("counter", CounterAggregationSchema),
    ready: Schema.Literal(false),
    notReadyReason: NE,
  }),
  Schema.Struct({
    ...catalogBase("gauge", GaugeAggregationSchema),
    ready: Schema.Literal(true),
    query: CatalogNameSchema,
  }),
  Schema.Struct({
    ...catalogBase("gauge", GaugeAggregationSchema),
    ready: Schema.Literal(false),
    notReadyReason: NE,
  }),
  Schema.Struct({
    ...catalogBase("duration", DurationAggregationSchema),
    ready: Schema.Literal(true),
    query: CatalogNameSchema,
  }),
  Schema.Struct({
    ...catalogBase("duration", DurationAggregationSchema),
    ready: Schema.Literal(false),
    notReadyReason: NE,
  }),
]);

export const SeatKeyKindSchema: Schema.Literals<readonly ["case", "field", "ancestor", "all"]> =
  Schema.Literals(["case", "field", "ancestor", "all"]);
export type SeatKeyKind = typeof SeatKeyKindSchema.Type;

// A trail spans multiple rosters. ADR 0122 keeps the name of the role that acted.
const MeasureRoleSchema: Schema.Literals<readonly [...typeof GUILD_ROLE_NAMES, "maintainer"]> =
  Schema.Literals([...GUILD_ROLE_NAMES, "maintainer"]);

export const MeasureRowSchema: Schema.Struct<{
  readonly family: typeof MeasureFamilySchema;
  readonly measure: typeof VitalSignMeasureNameSchema;
  readonly value: Schema.NullOr<typeof Schema.Finite>;
  readonly at: typeof Schema.Int;
  readonly case: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly project: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly repo: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly role: Schema.NullOr<typeof MeasureRoleSchema>;
  readonly seat: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly keyKind: Schema.NullOr<typeof SeatKeyKindSchema>;
  readonly key: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly model: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly account: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly runtime: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly specVersion: typeof Schema.NonEmptyString;
}> = Schema.Struct({
  family: MeasureFamilySchema,
  measure: VitalSignMeasureNameSchema,
  value: Schema.NullOr(Schema.Finite),
  at: Schema.Int,
  case: Schema.NullOr(NE),
  project: Schema.NullOr(NE),
  repo: Schema.NullOr(NE),
  role: Schema.NullOr(MeasureRoleSchema),
  seat: Schema.NullOr(NE),
  keyKind: Schema.NullOr(SeatKeyKindSchema),
  key: Schema.NullOr(NE),
  model: Schema.NullOr(NE),
  account: Schema.NullOr(NE),
  runtime: Schema.NullOr(NE),
  specVersion: NE,
});
export type MeasureRow = typeof MeasureRowSchema.Type;

const decodeCatalogEntry = Schema.decodeUnknownResult(MeasureCatalogEntrySchema);

export function defineMeasureCatalog<const T extends readonly MeasureCatalogEntry[]>(
  entries: T,
): T {
  const seen = new Set<string>();
  for (let i = 0; i < entries.length; i += 1) {
    const decoded = decodeCatalogEntry(entries[i], { onExcessProperty: "error" });
    if (Result.isFailure(decoded)) {
      throw new ViewError(
        "INVALID_VIEW",
        `Invalid measure catalog entry at index ${i}: ${decoded.failure.message}`,
      );
    }
    const entry = decoded.success;
    if (seen.has(entry.name)) {
      throw new ViewError("INVALID_VIEW", `Duplicate measure catalog name "${entry.name}"`);
    }
    seen.add(entry.name);
    if (new Set(entry.aggregations).size !== entry.aggregations.length) {
      throw new ViewError("INVALID_VIEW", `Duplicate aggregation on measure "${entry.name}"`);
    }
  }
  return entries;
}

const field = (path: string): ConfigLever => ({ kind: "field", path });
const pending = (note: string): ConfigLever => ({ kind: "pending", note });

const readyEntry = (
  family: MeasureFamily,
  name: VitalSignMeasureName,
  unit: string,
  spec: MeasureKindSpec,
  description: string,
  readFrom: string,
  configLevers: readonly [ConfigLever, ...ConfigLever[]],
  query: string = "vital-signs",
): MeasureCatalogEntry => ({
  ...spec,
  name,
  family,
  unit,
  description,
  readFrom,
  configLevers,
  ready: true,
  query,
});

const waitingEntry = (
  family: MeasureFamily,
  name: VitalSignMeasureName,
  unit: string,
  spec: MeasureKindSpec,
  description: string,
  readFrom: string,
  configLevers: readonly [ConfigLever, ...ConfigLever[]],
  notReadyReason: string,
): MeasureCatalogEntry => ({
  ...spec,
  name,
  family,
  unit,
  description,
  readFrom,
  configLevers,
  ready: false,
  notReadyReason,
});

const G_AVG: MeasureKindSpec = { kind: "gauge", aggregations: ["avg"] };
const G_P50_P90: MeasureKindSpec = { kind: "gauge", aggregations: ["p50", "p90"] };
const G_LAST: MeasureKindSpec = { kind: "gauge", aggregations: ["last"] };
const C_SUM: MeasureKindSpec = { kind: "counter", aggregations: ["sum"] };
const D_P50: MeasureKindSpec = { kind: "duration", aggregations: ["p50"] };
const D_P50_P90: MeasureKindSpec = { kind: "duration", aggregations: ["p50", "p90"] };
const D_P50_MAX: MeasureKindSpec = { kind: "duration", aggregations: ["p50", "max"] };
const D_ACK: MeasureKindSpec = { kind: "duration", aggregations: ["count", "p50", "p90", "max"] };
const COST_FROM =
  "`work-recorded` readings, under the seat's key as of the work (`keyKind`, `key`); `case` is set only for a case key";
const COST_LEVERS: readonly [ConfigLever, ...ConfigLever[]] = [
  field("seating.<role>"),
  field("accounts[].cap"),
  field("defaults.spendCapUsd"),
];
const ACK_LEVERS: readonly [ConfigLever, ...ConfigLever[]] = [
  field("seating.<role>"),
  pending("message ack policy (protocol config)"),
];

export const VITAL_SIGN_CATALOG: readonly MeasureCatalogEntry[] = defineMeasureCatalog([
  readyEntry(
    "works",
    "first-pass-rate",
    "ratio",
    G_AVG,
    "First result reading round accepted without reopen",
    "reading child cases and their verdict",
    [field("seating.<role>"), field("defaults.maxReopenRounds")],
  ),
  readyEntry(
    "works",
    "reopen-rate",
    "ratio",
    G_AVG,
    "Share of reading exits sent back to building",
    "`step-taken` reading to building, reopening, accepted or merging",
    [
      field("seating.<role>"),
      field("defaults.maxReopenRounds"),
      field("projects[].overrides.maxReopenRounds"),
    ],
  ),
  readyEntry(
    "works",
    "estimate-ratio",
    "ratio",
    G_P50_P90,
    "First built prodChangedLines (the PR's production-line diff at head against base, not this round's; changedLines on trails from before it) over latest design estimatedLines",
    "`outcome-design` estimatedLines and `outcome-build-result` prodChangedLines, or changedLines on older trails (the PR's diff at head against its base, not this round's)",
    [field("seating.builder")],
  ),
  waitingEntry(
    "works",
    "escaped-defects",
    "count",
    C_SUM,
    "Defect cases naming a closed outcome they escaped",
    "defect case referencing a closed outcome",
    [field("seating.<role>")],
    "waits for telar N5 (cases.closed)",
  ),
  readyEntry(
    "converges",
    "lines-pruned",
    "lines",
    C_SUM,
    "Lines removed by each outcome's latest build result (PR total diff at head against base, not this round's)",
    "`removedLines` in `outcome-build-result` answers (the PR's total diff at head against its base, not this round's)",
    [field("seating.builder"), field("initialCases[].subtraction")],
  ),
  readyEntry(
    "converges",
    "measures-regressed",
    "count",
    C_SUM,
    "Count of declared health measures that moved the wrong way at an outcome's health check",
    "the last `evidence.readings` on an outcome's `health.no-regression` against the last one another outcome shipped before it on that repo, by each measure's `better` as of the outcome's opening",
    [
      field("projects[].repos[].measures"),
      field("projects[].repos[].measureCommand"),
      field("defaults.allowNoRegressionOverride"),
    ],
  ),
  waitingEntry(
    "converges",
    "distance-to-ideal",
    "score",
    G_LAST,
    "Score of open violations against the repo's ideal",
    "repo ideal measures as observer readings",
    [
      field("projects[].repos[].idealPath"),
      field("projects[].repos[].measures"),
      field("projects[].repos[].measureCommand"),
    ],
    "needs telar F3 observer evidence and guild#14 ideal measures",
  ),
  readyEntry(
    "arrives",
    "order-to-seen",
    "ms",
    D_P50_P90,
    "Elapsed time from outcome case-opened to step-taken into seen",
    "`case-opened` to `step-taken` into `seen`",
    [
      field("projects[].repos[].productionCheck"),
      field("projects[].productionReady"),
      field("seating.<role>"),
    ],
  ),
  readyEntry(
    "arrives",
    "seen-share",
    "ratio",
    G_AVG,
    "Share of closed outcomes with seenBy != none that reached seen",
    "closed outcomes with `seenBy != 'none'` reaching `step-taken` into `seen`",
    [field("projects[].repos[].productionCheck"), field("projects[].productionReady")],
  ),
  readyEntry(
    "arrives",
    "wait-by-role",
    "ms",
    D_P50_MAX,
    "Elapsed time from a case's turn to the seat's answer",
    "prior `step-taken` or `case-opened` to `answer-recorded` by role",
    [field("seating.<role>")],
  ),
  readyEntry(
    "arrives",
    "time-to-read",
    "ms",
    D_ACK,
    "Elapsed time from first message delivery to first message-read",
    "`message-delivered` to `message-read`",
    ACK_LEVERS,
  ),
  readyEntry(
    "arrives",
    "time-to-ack",
    "ms",
    D_ACK,
    "Elapsed time from first message delivery to first message-acked",
    "`message-delivered` to `message-acked`",
    ACK_LEVERS,
  ),
  readyEntry(
    "arrives",
    "user-touches",
    "count",
    C_SUM,
    "User answers, messages and acks in each outcome's case tree",
    "user `answer-recorded`, `message-recorded` and `message-acked` in outcome tree",
    [field("defaults.maxExchangesPerConversation"), field("defaults.allowNoRegressionOverride")],
  ),
  readyEntry(
    "costs",
    "usd",
    "usd",
    C_SUM,
    "Spend in USD attributed per outcome, model and account",
    COST_FROM,
    COST_LEVERS,
  ),
  readyEntry(
    "costs",
    "tokens-input",
    "tokens",
    C_SUM,
    "Input tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVERS,
  ),
  readyEntry(
    "costs",
    "tokens-output",
    "tokens",
    C_SUM,
    "Output tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVERS,
  ),
  readyEntry(
    "costs",
    "tokens-cache-read",
    "tokens",
    C_SUM,
    "Cache-read tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVERS,
  ),
  readyEntry(
    "costs",
    "tokens-cache-write",
    "tokens",
    C_SUM,
    "Cache-write tokens attributed per outcome, model and account",
    COST_FROM,
    COST_LEVERS,
  ),
  readyEntry(
    "costs",
    "review-rounds",
    "count",
    C_SUM,
    "Distinct reading rounds opened per outcome",
    "reading child cases grouped by round",
    [field("seating.<role>"), field("defaults.maxReopenRounds")],
  ),
  readyEntry(
    "costs",
    "idle-wakes",
    "count",
    C_SUM,
    "Runner turns with no trail act recorded in their window",
    "`work-recorded` with no `answer-recorded`, `message-read` or `message-acked` by its seat between its `started_at` and `ended_at`",
    [field("seating.<role>"), pending("host pollIntervalMs")],
  ),
  readyEntry(
    "costs",
    "ci-duration",
    "ms",
    D_P50,
    "CI and feedback-loop duration reported by observers",
    "`evidence.durationMs` on `ci.green` `check-observed`: from the first start to the last completion across the required runs",
    [field("projects[].repos[].ci.requiredChecks")],
  ),
]);

export const compactSql = (sql: string): string => sql.replaceAll(/\s+/g, " ").trim();

const SEATS_CTE: string = compactSql(`
  seats AS MATERIALIZED (
    SELECT json_extract(s.payload, '$.seat_id') AS seat_id,
           json_extract(s.payload, '$.role') AS role,
           CASE json_extract(s.payload, '$.binding.kind')
             WHEN 'scope' THEN 'field' ELSE json_extract(s.payload, '$.binding.kind')
           END AS key_kind,
           CASE json_extract(s.payload, '$.binding.kind')
             WHEN 'case' THEN json_extract(s.payload, '$.binding.case_id')
             WHEN 'ancestor' THEN json_extract(s.payload, '$.binding.case_id')
             WHEN 'field' THEN json_extract(s.payload, '$.binding.field') || '=' || json_extract(s.payload, '$.binding.value')
             WHEN 'scope' THEN 'scope=' || json_extract(s.payload, '$.binding.scope')
           END AS seat_key,
           json_extract(s.payload, '$.holder.model') AS model,
           json_extract(s.payload, '$.holder.account') AS account,
           json_extract(s.payload, '$.holder.runtime') AS runtime,
           s.seq AS from_seq,
           LEAD(s.seq) OVER (PARTITION BY json_extract(s.payload, '$.seat_id') ORDER BY s.seq) AS until_seq
    FROM facts s WHERE s.kind = 'seat-bound'
  )
`);

export const seatAsOf = (alias: string, seat: string, seq: string): string =>
  `${alias}.seat_id = ${seat} AND ${alias}.from_seq <= ${seq} AND (${alias}.until_seq IS NULL OR ${seq} < ${alias}.until_seq)`;

// Materialize extracted keys once so SQLite can index the joins for the whole report.
// For a lookup by case and sequence, unary + on kind keeps SQLite from scanning
// the entire kind index backwards for every case.
export const TRAIL_DIMENSION_CTES: string = compactSql(`
  ${SEATS_CTE},
  case_own AS MATERIALIZED (
    SELECT o.case_id, o.at_ms AS opened_at, o.spec_version AS opened_spec,
           json_extract(o.payload, '$.protocol') AS protocol,
           json_extract(o.payload, '$.parent') AS parent_id,
           json_extract(o.payload, '$.data.project') AS project,
           json_extract(o.payload, '$.data.seenBy') AS seen_by,
           COALESCE(
             (SELECT json_extract(r.payload, '$.value') FROM facts r
              WHERE r.case_id = o.case_id AND +r.kind = 'case-data-recorded'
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
  case_dims AS MATERIALIZED (
    SELECT case_id, project, repo FROM (
      SELECT case_id, project, repo, ROW_NUMBER() OVER (PARTITION BY case_id ORDER BY depth DESC) AS rn
      FROM case_lineage
    ) WHERE rn = 1
  ),
  case_outcome(case_id, outcome_id, depth) AS (
    SELECT case_id, case_id, 0 FROM case_own WHERE protocol = 'outcome'
    UNION ALL
    SELECT c.case_id, co.outcome_id, co.depth + 1
    FROM case_outcome co CROSS JOIN case_own c ON c.parent_id = co.case_id
    WHERE c.protocol != 'outcome' AND co.depth < 16
  )
`);

export const withDimensions = (select: string): string =>
  `WITH RECURSIVE ${TRAIL_DIMENSION_CTES} SELECT * FROM (${select})`;

const FAMILY_LABELS: Readonly<Record<MeasureFamily, string>> = {
  works: "Works",
  converges: "Converges",
  arrives: "Arrives",
  costs: "Costs little",
};

const ROW_SHAPE_FIELDS: readonly (readonly [string, string, string])[] = [
  ["`family`", "string", "Catalog measure family (`works`, `converges`, `arrives` or `costs`)"],
  ["`measure`", "string", "Catalog measure name (`[a-z][a-z0-9-]*`)"],
  ["`value`", "number \\| null", "Measured value in the catalog unit; `null` means n/a, never 0"],
  ["`at`", "integer", "Engine clock timestamp in Unix milliseconds"],
  [
    "`case`",
    "string \\| null",
    "Case id the row belongs to (the enclosing outcome for work); `null` when the row belongs to no case",
  ],
  ["`project`", "string \\| null", "Project id from the case or its enclosing outcome"],
  ["`repo`", "string \\| null", "Repository id from case data or its enclosing outcome"],
  ["`role`", "string \\| null", "Guild role that acted, or `null` for outcome-wide rows"],
  ["`seat`", "string \\| null", "Seat id that acted, or `null` when no single seat owns the row"],
  [
    "`keyKind`",
    "string \\| null",
    "Kind of the seat's key as of the act: `case`, `field`, `ancestor` or `all`",
  ],
  [
    "`key`",
    "string \\| null",
    "The seat's key: the case id, `<field>=<value>` or the ancestor case id; `null` for `all`",
  ],
  ["`model`", "string \\| null", "`model` in the seat's `seat-bound` holder as of the act"],
  ["`account`", "string \\| null", "`account` in the seat's `seat-bound` holder as of the act"],
  ["`runtime`", "string \\| null", "`runtime` in the seat's `seat-bound` holder as of the act"],
  ["`specVersion`", "string", "SHA-256 `spec_version` of the fact that produced the row"],
];

function formatLevers(levers: readonly ConfigLever[]): string {
  return levers
    .map((lever) => (lever.kind === "field" ? `\`${lever.path}\`` : `pending: ${lever.note}`))
    .join(", ");
}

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
  catalog: readonly MeasureCatalogEntry[] = VITAL_SIGN_CATALOG,
): string {
  const ready = catalog.filter((entry) => entry.ready);
  const notReady = catalog.filter((entry) => !entry.ready);
  return [
    "<!-- Generated from modules/queries/lib/catalog.ts by scripts/build-measures-doc.sh. Do not edit by hand. -->",
    "",
    "# Vital-sign measures",
    "",
    "Every vital sign is a read-only SQL view over `telar.trail/1` decoded with `MeasureRowSchema` ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md), [ADR 0021](../adr/0021-vital-signs-are-named-queries-one-family-per-goal.md), [ADR 0065](../adr/0065-guild-declares-queries-and-telar-runs-them.md)). Learn the model in [Facts, provenance, and measures](../learn/measures-and-health.md#facts-provenance-and-measures) and [Queries and vital signs](../learn/measures-and-health.md#queries-and-vital-signs). See [Exports](exports.md#guild) for the installation surface, [Team configuration](config.md) for config levers, and [Improve with measures](../how-to/improve-with-measures.md) for the measure loop.",
    "",
    "Run all ready vital signs together from a team configuration directory:",
    "",
    "```sh",
    "telar query vital-signs",
    "```",
    "",
    "Filter by family or measure with `--match` (for example `telar query vital-signs --match arrives` or `telar query vital-signs --match wait-by-role`).",
    "",
    "To inspect one case's state, cost, or trail narrative, run `telar case <id>` or `telar case <id> --story`.",
    "",
    "`telar query decisions <case>` lists decisions on a case a seat can see, newest first (default limit 50; pass `--limit 0` for all rows and `--json` for untruncated values), one row per decision: `ts`, `case`, `role`, `id`, `decision`, `why`, `evidence` and `supersedes` ([Decisions](../learn/work-and-roles.md#decisions)).",
    "",
    "## Row shape",
    "",
    "Every vital-signs row has the same fifteen columns. Unknown dimensions are `null`, never guessed or coerced to zero.",
    "",
    ...formatMarkdownTable(["Field", "Type", "Source"], ROW_SHAPE_FIELDS),
    "",
    "## Ready measures",
    "",
    ...formatMarkdownTable(
      ["Family", "Measure", "Unit", "Kind", "Aggregations", "Read from", "Config lever", "View"],
      ready.map((e) => [
        FAMILY_LABELS[e.family],
        `\`${e.name}\``,
        e.unit,
        e.kind,
        e.aggregations.join(", "),
        e.readFrom,
        formatLevers(e.configLevers),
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
        formatLevers(e.configLevers),
        e.ready ? "" : e.notReadyReason,
      ]),
    ),
    "",
  ].join("\n");
}
