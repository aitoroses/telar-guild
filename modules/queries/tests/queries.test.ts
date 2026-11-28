import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  MeasureCatalogEntrySchema,
  TRAIL_FACT_COLUMNS,
  TrailQueryError,
  defineMeasureCatalog,
  defineQuery,
  isTrailDb,
  openTrail,
  withTrail,
  type MeasureCatalogEntry,
  type TrailDb,
  type TrailQuery,
} from "../index.ts";

const MINIMAL_TRAIL_DDL = `
CREATE TABLE spec_artifacts (
  cases_hash TEXT PRIMARY KEY NOT NULL,
  canonical_json TEXT NOT NULL,
  stored_at_ms INTEGER NOT NULL
) STRICT;
CREATE TABLE facts (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  id TEXT NOT NULL UNIQUE,
  at_ms INTEGER NOT NULL,
  kind TEXT NOT NULL,
  case_id TEXT,
  spec_version TEXT NOT NULL REFERENCES spec_artifacts(cases_hash),
  source TEXT NOT NULL,
  ref TEXT,
  method TEXT NOT NULL,
  payload TEXT NOT NULL
) STRICT;
`;

function withTempDb(setup: (db: DatabaseSync) => void, run: (dbPath: string) => void): void {
  const dir = mkdtempSync(path.join(tmpdir(), "telar-queries-unit-"));
  const dbPath = path.join(dir, "trail.sqlite");
  try {
    const db = new DatabaseSync(dbPath);
    try {
      setup(db);
    } finally {
      db.close();
    }
    run(dbPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function seedMinimalRow(db: DatabaseSync): void {
  db.exec(MINIMAL_TRAIL_DDL);
  db.prepare(
    "INSERT INTO spec_artifacts (cases_hash, canonical_json, stored_at_ms) VALUES (?, ?, ?)",
  ).run("sha-1", "{}", 100);
  db.prepare(
    "INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run("b1", "f1", 100, "case-opened", "c1", "sha-1", "engine", null, "step", "{}");
}

function expectTrailErrorCode(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (err: unknown) {
    expect(err).toBeInstanceOf(TrailQueryError);
    if (err instanceof TrailQueryError) {
      expect(err.code).toBe(code);
    }
    return;
  }
  expect.unreachable(`Expected TrailQueryError(${code})`);
}

describe("openTrail and TrailDb boundary", () => {
  it("refuses non-trail DBs and missing required fact columns, while allowing extra columns", () => {
    withTempDb(
      (db) => {
        db.exec("CREATE TABLE unrelated (x INTEGER);");
      },
      (dbPath) => {
        expectTrailErrorCode(() => openTrail(dbPath), "INVALID_TRAIL");
      },
    );

    withTempDb(
      (db) => {
        db.exec(`
          CREATE TABLE spec_artifacts (cases_hash TEXT PRIMARY KEY NOT NULL) STRICT;
          CREATE TABLE facts (seq INTEGER PRIMARY KEY, id TEXT NOT NULL) STRICT;
        `);
      },
      (dbPath) => {
        expectTrailErrorCode(() => openTrail(dbPath), "INVALID_TRAIL");
      },
    );

    withTempDb(
      (db) => {
        seedMinimalRow(db);
        db.exec("ALTER TABLE facts ADD COLUMN future_col TEXT;");
      },
      (dbPath) => {
        const rows = withTrail(dbPath, (trail) => {
          expect(isTrailDb(trail)).toBe(true);
          const q = defineQuery({
            name: "read-with-extra-col",
            version: 1,
            row: Schema.Struct({
              id: Schema.NonEmptyString,
              futureCol: Schema.NullOr(Schema.String),
            }),
            sql: "SELECT id, future_col AS futureCol FROM facts",
          });
          return q.run(trail);
        });
        expect(rows).toEqual([{ id: "f1", futureCol: null }]);
      },
    );
  });

  it("enforces read-only SQLite access on TrailDb", () => {
    withTempDb(seedMinimalRow, (dbPath) => {
      const writeQuery = defineQuery({
        name: "bad-write",
        version: 1,
        row: Schema.Struct({}),
        sql: "DELETE FROM facts",
      });
      withTrail(dbPath, (trail) => {
        expectTrailErrorCode(() => writeQuery.run(trail), "SQL_ERROR");
      });
    });
  });
});

describe("defineQuery definition, params, and strict row decoding", () => {
  it("rejects invalid query names, non-positive versions, and blank SQL", () => {
    const Row = Schema.Struct({ n: Schema.Int });
    expectTrailErrorCode(
      () => defineQuery({ name: "Bad_Name", version: 1, row: Row, sql: "SELECT 1 AS n" }),
      "INVALID_QUERY_DEF",
    );
    expectTrailErrorCode(
      () => defineQuery({ name: "bad-version", version: 0, row: Row, sql: "SELECT 1 AS n" }),
      "INVALID_QUERY_DEF",
    );
    expectTrailErrorCode(
      () => defineQuery({ name: "float-version", version: 1.5, row: Row, sql: "SELECT 1 AS n" }),
      "INVALID_QUERY_DEF",
    );
    expectTrailErrorCode(
      () => defineQuery({ name: "blank-sql", version: 1, row: Row, sql: "   " }),
      "INVALID_QUERY_DEF",
    );
  });

  it("decodes rows strictly with onExcessProperty error and binds validated named params", () => {
    withTempDb(seedMinimalRow, (dbPath) => {
      const byKind = defineQuery({
        name: "facts-by-kind",
        version: 1,
        params: Schema.Struct({ kind: Schema.NonEmptyString }),
        row: Schema.Struct({
          seq: Schema.Int,
          id: Schema.NonEmptyString,
          kind: Schema.NonEmptyString,
        }),
        sql: "SELECT seq, id, kind FROM facts WHERE kind = :kind",
      });
      const extraCol = defineQuery({
        name: "extra-column",
        version: 1,
        row: Schema.Struct({ id: Schema.NonEmptyString }),
        sql: "SELECT id, kind FROM facts",
      });
      const wrongType = defineQuery({
        name: "wrong-type",
        version: 1,
        row: Schema.Struct({ id: Schema.Int }),
        sql: "SELECT id FROM facts",
      });
      const unknownParam = defineQuery({
        name: "unknown-param",
        version: 1,
        params: Schema.Struct({ ghost: Schema.NonEmptyString }),
        row: Schema.Struct({ id: Schema.NonEmptyString }),
        sql: "SELECT id FROM facts",
      });

      withTrail(dbPath, (trail) => {
        expect(byKind.run(trail, { kind: "case-opened" })).toEqual([
          { seq: 1, id: "f1", kind: "case-opened" },
        ]);
        expect(byKind.run(trail, { kind: "other" })).toEqual([]);
        expectTrailErrorCode(() => byKind.run(trail, { kind: "" }), "INVALID_PARAMS");
        expectTrailErrorCode(() => extraCol.run(trail), "ROW_DECODE_ERROR");
        expectTrailErrorCode(() => wrongType.run(trail), "ROW_DECODE_ERROR");
        expectTrailErrorCode(() => unknownParam.run(trail, { ghost: "x" }), "SQL_ERROR");
      });
    });
  });

  it("enforces TrailDb, TrailQuery, and params invariants at compile time", () => {
    expect(TRAIL_FACT_COLUMNS).toContain("spec_version");
    const noParams = defineQuery({
      name: "count-facts",
      version: 1,
      row: Schema.Struct({ n: Schema.Int }),
      sql: "SELECT COUNT(*) AS n FROM facts",
    });
    const withParams = defineQuery({
      name: "by-id",
      version: 1,
      params: Schema.Struct({ id: Schema.NonEmptyString }),
      row: Schema.Struct({ id: Schema.NonEmptyString }),
      sql: "SELECT id FROM facts WHERE id = :id",
    });

    type FakeTrail = { readonly path: string; close: () => void };
    type SpreadTrail = { readonly [K in keyof TrailDb]: TrailDb[K] };
    type FakeQuery = { readonly [K in keyof typeof noParams]: (typeof noParams)[K] };
    // @ts-expect-error object literal is not assignable to TrailDb
    const fakeTrailBlocked: FakeTrail extends TrailDb ? true : false = true;
    // @ts-expect-error spread copy loses private #db and is not assignable to TrailDb
    const spreadTrailBlocked: SpreadTrail extends TrailDb ? true : false = true;
    // @ts-expect-error object literal is not assignable to TrailQuery
    const fakeQueryBlocked: FakeQuery extends TrailQuery<{ readonly n: number }> ? true : false =
      true;

    const compileChecks = (trail: TrailDb): void => {
      // @ts-expect-error parameterless query rejects second argument
      noParams.run(trail, { extra: 1 });
      // @ts-expect-error parameterized query requires params argument
      withParams.run(trail);
    };
    expect([fakeTrailBlocked, spreadTrailBlocked, fakeQueryBlocked]).toEqual([true, true, true]);
    expect(typeof compileChecks).toBe("function");
  });
});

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
    expect(badGauge.kind).toBe("gauge");
    expect(emptyAgg.kind).toBe("counter");
  });
});
