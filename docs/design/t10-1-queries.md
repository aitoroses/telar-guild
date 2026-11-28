# T10.1 Design: Trail Queries, Measure Catalog, and Query Proofs

## 1. Goal and binding decisions

T10.1 moves the first slice of T10 ([telar-guild#8](https://github.com/aitoroses/telar-guild/issues/8)) into Milestone B so T7 PR 4 (`judgmentAccuracy`) and T9 PR 3 (`ackMeasures`) share one query API, one measure catalog type, and one story-gate query proof path ([README](README.md#order), Q1, Q2). The `telar` pin stays at `76408eb`.

- Queries are plain SQL with an Effect Schema row over `node:sqlite`, tested on trails produced by real scenarios ([ADR 0014](../adr/0014-the-trail-is-the-one-truth-and-queries-are-plain-sql-with-effect-schema.md)).
- Measures declare `name`, `unit`, `kind` (`counter`, `gauge`, `duration`), and allowed aggregations in one catalog type ([ADR 0015](../adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md)).
- Query-backed stories count in the story gate only when both scenario and query proof pass in the same live pinned run ([ADR 0042](../adr/0042-every-user-story-has-a-scenario-gated-by-milestone.md)). Mark Story 10 as Milestone `C` (Q2).
- Never re-implement a telar check in TypeScript ([ADR 0041](../adr/0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)).

## 2. Data shapes and public surface

### `modules/queries/index.ts`

```ts
export type TrailDb = { readonly path: string; close(): void /* private #db */ };
export const TRAIL_FACT_COLUMNS = [
  "seq", "id", "batch_id", "at_ms", "case_id", "spec_version",
  "source", "ref", "method", "kind", "payload",
] as const;
export declare function openTrail(trailPath: string): TrailDb;
export declare function withTrail<A>(trailPath: string, fn: (trail: TrailDb) => A): A;
export declare function isTrailDb(value: unknown): value is TrailDb;

export type SqlParamValue = string | number | bigint | null;
export type SqlParamRecord = Readonly<Record<string, SqlParamValue>>;
export const QueryName: Schema.brand<Schema.String, "QueryName">; // /^[a-z][a-z0-9-]*$/
export const QueryVersion: Schema.brand<typeof Schema.Int, "QueryVersion">; // Int >= 1
export type TrailQueryErrorCode =
  | "INVALID_QUERY_DEF" | "INVALID_TRAIL" | "INVALID_PARAMS" | "SQL_ERROR" | "ROW_DECODE_ERROR";
export class TrailQueryError extends Error { readonly code: TrailQueryErrorCode; }

export type TrailQuery<Row, Params extends SqlParamRecord | undefined = undefined> = /* private #brand */ {
  readonly name: QueryName;
  readonly version: QueryVersion;
  readonly params: Params extends SqlParamRecord ? Schema.Decoder<Params> : undefined;
  readonly row: Schema.Decoder<Row>;
  readonly sql: string;
  readonly run: Params extends SqlParamRecord
    ? (trail: TrailDb, params: Params) => readonly Row[]
    : (trail: TrailDb) => readonly Row[];
};
export declare function defineQuery<Row>(def: {
  readonly name: string; readonly version: number; readonly row: Schema.Decoder<Row>; readonly sql: string;
}): TrailQuery<Row, undefined>;
export declare function defineQuery<Row, Params extends SqlParamRecord>(def: {
  readonly name: string; readonly version: number;
  readonly params: Schema.Decoder<Params>; readonly row: Schema.Decoder<Row>; readonly sql: string;
}): TrailQuery<Row, Params>;

// ADR 0015 catalog type. Plain literal name and unit let T9.3 use `as const satisfies readonly MeasureCatalogEntry[]`.
export type CounterAggregation = "count" | "sum" | "avg" | "min" | "max" | "p50" | "p90" | "p95" | "p99";
export type GaugeAggregation = "count" | "avg" | "min" | "max" | "p50" | "p90" | "p95" | "p99" | "last";
export type DurationAggregation = "count" | "sum" | "avg" | "min" | "max" | "p50" | "p90" | "p95" | "p99";
export type MeasureCatalogEntry =
  | { readonly name: string; readonly unit: string; readonly kind: "counter"; readonly aggregations: readonly [CounterAggregation, ...CounterAggregation[]] }
  | { readonly name: string; readonly unit: string; readonly kind: "gauge"; readonly aggregations: readonly [GaugeAggregation, ...GaugeAggregation[]] }
  | { readonly name: string; readonly unit: string; readonly kind: "duration"; readonly aggregations: readonly [DurationAggregation, ...DurationAggregation[]] };
export const MeasureCatalogEntrySchema: Schema.Decoder<MeasureCatalogEntry>;
export declare function defineMeasureCatalog<const T extends readonly MeasureCatalogEntry[]>(entries: T): T;
```

### `modules/scenarios/index.ts` and `scripts/run-suite.ts`

- `ScenarioQueryProof = { readonly name: string; readonly assert: (trail: TrailDb) => void }`, attached via `NamedScenarioFile.queryProofs?: readonly [ScenarioQueryProof, ...ScenarioQueryProof[]]`.
- `runScenarioWithTrail<A>(scenario: ScenarioV1, fn: (trail: TrailDb) => A, options?: { bin?, repoRoot?, pluginArgs?, invoke? }): A` runs `check scenario`, `scenario run --trail`, and `scenario replay` via `resolvePinnedTelarBin`, runs `withTrail(trailPath, fn)`, and removes its temp dir in `finally`.
- `StoryEntry` adds `readonly requiresQueryProof?: true` on `story-35` and `story-44`. `PassedScenarioRunRecord` adds optional `queryProofs: readonly string[]`, and `FailedScenarioRunRecord` adds optional `queryProof: string`. `runScenarioSuite` runs attached `queryProofs` on each scenario's live trail after replay, fails the record on any throw, and refuses orphaned proof ids. `checkStoryCoverage` credits a `requiresQueryProof` story only when a passing run carries at least one `queryProof`.

## 3. Module map and DAG

Insert `queries` between `protocols` and `scenarios` in `lint/module-seams.mjs`:

```text
primitives (0) <- config (1) <- messages (2) <- protocols (3) <- queries (4) <- scenarios (5)
```

`queries` may import types from `primitives`..`protocols` (such as `GuildRoleSchema` in T9.3). `scenarios` imports `queries` for `runScenarioWithTrail` and `ScenarioQueryProof`. Query-engine unit tests live in `modules/queries/tests/queries.test.ts`, and real-trail scenario proofs live in `modules/scenarios/tests/trail-query.test.ts` and `tests/run-suite.test.ts`, keeping `no-reverse-dependency` intact.

## 4. Boundaries

| Boundary                  | Single source of truth                               | Single decode path                                                                                                                                                                                                                                | Conformance test                                              |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Trail SQLite -> `TrailDb` | telar `SqliteTrailStore` (`spec_artifacts`, `facts`) | `openTrail` opens `{ readOnly: true, defensive: true }` and verifies `spec_artifacts` plus all `TRAIL_FACT_COLUMNS` via `PRAGMA table_info(facts)`. Makes zero assumptions on `kind` values or `payload` JSON keys so T6a-T9a facts query cleanly | `queries.test.ts`, `trail-query.test.ts`                      |
| SQLite row -> `Row`       | Query `row` Effect Schema                            | `Schema.decodeUnknownResult(row)(raw, { onExcessProperty: "error" })` on every `stmt.all(...)` row, failing with `ROW_DECODE_ERROR` naming query and row index                                                                                    | `queries.test.ts`, `trail-query.test.ts`                      |
| Params -> SQLite bind     | Query `params` Effect Schema                         | `Schema.decodeUnknownResult(params)(input, { onExcessProperty: "error" })` with `allowBareNamedParameters: true, allowUnknownNamedParameters: false`                                                                                              | `queries.test.ts`                                             |
| Catalog entries           | `MeasureCatalogEntrySchema`                          | `defineMeasureCatalog` decodes each entry and refuses duplicate names or duplicate aggregations                                                                                                                                                   | `queries.test.ts`                                             |
| Scenario -> story gate    | Pinned `telar` + `STORY_INVENTORY`                   | `runScenarioWithTrail` and `runScenarioSuite` both run `check`, `run --trail`, `replay`, then `withTrail`. `checkStoryCoverage` enforces `requiresQueryProof`                                                                                     | `trail-query.test.ts`, `stories.test.ts`, `run-suite.test.ts` |

## 5. Invariants as types

| Type                                               | Invariant                                                        | Failure ruled out                                      |
| -------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------ |
| `TrailDb` (private `#db`, type-only export)        | Only `openTrail` or `withTrail` builds one                       | Passing a writable or unverified DB to `query.run`     |
| `TrailQuery` (private `#brand`, conditional `run`) | Only `defineQuery` builds one and requires `params` iff declared | Hand-rolled queries, missing or extra SQL params       |
| `SqlParamRecord`                                   | Values limited to `string \| number \| bigint \| null`           | `undefined`, booleans, or objects reaching SQLite bind |
| `MeasureCatalogEntry` union by `kind`              | Non-empty `aggregations` and `gauge` excludes `"sum"`            | Empty aggregations or summing a gauge                  |
| `ScenarioRunRecord` + `requiresQueryProof`         | Non-passing records hold no `stories` or `queryProofs`           | Crediting Story 35 or 44 without a passing query proof |

Threat model ([ADR 0055](../adr/0055-every-guarantee-states-its-threat-model.md)): types and seam lints protect against honest mistakes in guild and team code. Deliberate in-process tampering is out of scope.

## 6. Cross-repo contracts and size plan

`telar` owns the SQLite trail DDL (`spec_artifacts`, `facts`) and `telar scenario run --trail` / `replay`. `guild` owns `defineQuery`, `TrailDb`, `MeasureCatalogEntry`, `runScenarioWithTrail`, and story-gate query proofs.

| PR  | Scope                                                                                                                                                                                                          | Est. lines | Generated files | Proof on its own                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: | --------------: | -------------------------------------------------------------------------- |
| 1   | `docs/design/t10-1-queries.md` (this design)                                                                                                                                                                   |       ~118 |               0 | `just fmt-check`, `just hygiene`                                           |
| 2   | `modules/queries` (`openTrail`, `defineQuery`, `MeasureCatalogEntry`), `lint/module-seams.mjs`, `runScenarioWithTrail`, story-gate query proofs (`stories.ts`, `run-suite.ts`), Story 10 marked `C`, and tests |       ~650 |               0 | `just check` green at pin `76408eb` (one vertical slice under 1,000 lines) |

## 7. Named tests and out of scope

1. `modules/queries/tests/queries.test.ts` proves `defineQuery` validation, read-only write refusal, strict row decode (`onExcessProperty: "error"`), named param bind and refusal, non-trail SQLite refusal, `defineMeasureCatalog` duplicate refusal, T9 `ACK_MEASURE_CATALOG` `satisfies` compatibility, and `@ts-expect-error` compile-fail checks (`TrailDb` literal, `TrailQuery` literal, missing/extra params, gauge `"sum"`, empty `aggregations`).
2. `modules/scenarios/tests/trail-query.test.ts` proves `runScenarioWithTrail` runs a tracer scenario with pinned `telar`, queries all `TRAIL_FACT_COLUMNS`, fails with `ROW_DECODE_ERROR` on a mismatched row schema, and raises `ScenarioTrailError` on scenario failure.
3. `modules/scenarios/tests/stories.test.ts` proves Story 10 is Milestone `C`, Stories 35 and 44 carry `requiresQueryProof: true`, `checkStoryCoverage` requires `queryProofs` for them, and `parseRunReport` rejects `queryProofs` on failed runs.
4. `tests/run-suite.test.ts` proves a passing `ScenarioQueryProof` credits its story and records `queryProofs`, a failing or decode-error proof fails the run and withholds credit, and an orphaned proof id throws.
5. `tests/rules.test.ts` proves `protocols <- queries <- scenarios` in `module-seams/no-reverse-dependency`.

Out of scope: domain queries (`judgmentAccuracy` in T7.4, `ackMeasures` in T9.3, vital signs in C), external tables (Story 53), fact provenance enforcement (Story 52), and switching `just stories` to `--require-milestone B` (T9.3).
