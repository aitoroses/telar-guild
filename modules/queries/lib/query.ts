import type { SQLInputValue } from "node:sqlite";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { TrailQueryError, executeTrailSelect, type TrailDb } from "./trail.ts";

const QUERY_NAME_RE = /^[a-z][a-z0-9-]*$/;

export const QueryName: Schema.brand<Schema.String, "QueryName"> = Schema.String.pipe(
  Schema.check(Schema.isPattern(QUERY_NAME_RE)),
  Schema.brand("QueryName"),
);
export type QueryName = typeof QueryName.Type;

export const QueryVersion: Schema.brand<typeof Schema.Int, "QueryVersion"> = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  Schema.brand("QueryVersion"),
);
export type QueryVersion = typeof QueryVersion.Type;

const decodeQueryName = Schema.decodeUnknownResult(QueryName);
const decodeQueryVersion = Schema.decodeUnknownResult(QueryVersion);

export const queryName: (value: string) => QueryName = Schema.decodeUnknownSync(QueryName);
export const queryVersion: (value: number) => QueryVersion = Schema.decodeUnknownSync(QueryVersion);

export type SqlParamValue = string | number | bigint | null;
export type SqlParamRecord = Readonly<Record<string, SqlParamValue>>;

export interface TrailQueryDefNoParams<Row> {
  readonly name: string;
  readonly version: number;
  readonly params?: undefined;
  readonly row: Schema.Decoder<Row>;
  readonly sql: string;
}

export interface TrailQueryDefWithParams<Row, Params extends SqlParamRecord> {
  readonly name: string;
  readonly version: number;
  readonly params: Schema.Decoder<Params>;
  readonly row: Schema.Decoder<Row>;
  readonly sql: string;
}

export type TrailQueryDef<
  Row,
  Params extends SqlParamRecord | undefined = undefined,
> = Params extends SqlParamRecord
  ? TrailQueryDefWithParams<Row, Params>
  : TrailQueryDefNoParams<Row>;

class TrailQueryBase<Row> {
  readonly #name: QueryName;
  readonly #version: QueryVersion;
  readonly #row: Schema.Decoder<Row>;
  readonly #sql: string;
  constructor(name: QueryName, version: QueryVersion, row: Schema.Decoder<Row>, sql: string) {
    this.#name = name;
    this.#version = version;
    this.#row = row;
    this.#sql = sql;
  }
  get name(): QueryName {
    return this.#name;
  }
  get version(): QueryVersion {
    return this.#version;
  }
  get row(): Schema.Decoder<Row> {
    return this.#row;
  }
  get sql(): string {
    return this.#sql;
  }
}

class TrailQueryNoParams<Row> extends TrailQueryBase<Row> {
  readonly #run: (trail: TrailDb) => readonly Row[];
  constructor(
    name: QueryName,
    version: QueryVersion,
    row: Schema.Decoder<Row>,
    sql: string,
    run: (trail: TrailDb) => readonly Row[],
  ) {
    super(name, version, row, sql);
    this.#run = run;
    Object.freeze(this);
  }
  get params(): undefined {
    return undefined;
  }
  get run(): (trail: TrailDb) => readonly Row[] {
    return this.#run;
  }
}

class TrailQueryWithParams<Row, Params extends SqlParamRecord> extends TrailQueryBase<Row> {
  readonly #params: Schema.Decoder<Params>;
  readonly #run: (trail: TrailDb, params: Params) => readonly Row[];
  constructor(
    name: QueryName,
    version: QueryVersion,
    params: Schema.Decoder<Params>,
    row: Schema.Decoder<Row>,
    sql: string,
    run: (trail: TrailDb, params: Params) => readonly Row[],
  ) {
    super(name, version, row, sql);
    this.#params = params;
    this.#run = run;
    Object.freeze(this);
  }
  get params(): Schema.Decoder<Params> {
    return this.#params;
  }
  get run(): (trail: TrailDb, params: Params) => readonly Row[] {
    return this.#run;
  }
}

export type TrailQuery<
  Row,
  Params extends SqlParamRecord | undefined = undefined,
> = Params extends SqlParamRecord ? TrailQueryWithParams<Row, Params> : TrailQueryNoParams<Row>;

function isSqlScalar(value: unknown): value is SqlParamValue {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    typeof value === "bigint"
  );
}

function toSqlParams(decoded: SqlParamRecord, queryLabel: string): Record<string, SQLInputValue> {
  const out: Record<string, SQLInputValue> = {};
  for (const [key, value] of Object.entries(decoded)) {
    if (!isSqlScalar(value)) {
      throw new TrailQueryError(
        "INVALID_PARAMS",
        `Query ${queryLabel} parameter "${key}" must be a finite SQLite scalar (string, number, bigint, or null)`,
        { query: queryLabel },
      );
    }
    out[key] = value;
  }
  return out;
}

function parseQueryMeta(
  rawName: string,
  rawVersion: number,
  rawSql: string,
): { readonly name: QueryName; readonly version: QueryVersion; readonly sql: string } {
  const nameRes = decodeQueryName(rawName);
  if (Result.isFailure(nameRes)) {
    throw new TrailQueryError(
      "INVALID_QUERY_DEF",
      `Invalid query name ${JSON.stringify(rawName)}: ${nameRes.failure.message}`,
    );
  }
  const versionRes = decodeQueryVersion(rawVersion);
  if (Result.isFailure(versionRes)) {
    throw new TrailQueryError(
      "INVALID_QUERY_DEF",
      `Invalid query version ${String(rawVersion)} for ${nameRes.success}: ${versionRes.failure.message}`,
    );
  }
  const sql = rawSql.trim();
  if (sql.length === 0) {
    throw new TrailQueryError(
      "INVALID_QUERY_DEF",
      `Query ${nameRes.success}@${versionRes.success} SQL must be non-empty`,
    );
  }
  return { name: nameRes.success, version: versionRes.success, sql };
}

function decodeRows<Row>(
  rawRows: readonly Record<string, unknown>[],
  decodeRow: (
    input: unknown,
    options?: { readonly onExcessProperty?: "error" },
  ) => Result.Result<Row, Schema.SchemaError>,
  queryLabel: string,
): readonly Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < rawRows.length; i += 1) {
    const decoded = decodeRow(rawRows[i], { onExcessProperty: "error" });
    if (Result.isFailure(decoded)) {
      throw new TrailQueryError(
        "ROW_DECODE_ERROR",
        `Query ${queryLabel} failed to decode row ${i}: ${decoded.failure.message}`,
        { query: queryLabel, rowIndex: i, cause: decoded.failure },
      );
    }
    rows.push(decoded.success);
  }
  return Object.freeze(rows);
}

export function defineQuery<Row>(def: TrailQueryDefNoParams<Row>): TrailQuery<Row>;
export function defineQuery<Row, Params extends SqlParamRecord>(
  def: TrailQueryDefWithParams<Row, Params>,
): TrailQuery<Row, Params>;
export function defineQuery<Row, Params extends SqlParamRecord>(
  def: TrailQueryDefNoParams<Row> | TrailQueryDefWithParams<Row, Params>,
): TrailQueryNoParams<Row> | TrailQueryWithParams<Row, Params> {
  const { name, version, sql } = parseQueryMeta(def.name, def.version, def.sql);
  const queryLabel = `${name}@${version}`;
  const decodeRow = Schema.decodeUnknownResult(def.row);
  if (def.params === undefined) {
    return new TrailQueryNoParams<Row>(name, version, def.row, sql, (trail) => {
      const rawRows = executeTrailSelect(trail, sql, queryLabel);
      return decodeRows(rawRows, decodeRow, queryLabel);
    });
  }
  const paramsSchema = def.params;
  const decodeParams = Schema.decodeUnknownResult(paramsSchema);
  return new TrailQueryWithParams<Row, Params>(
    name,
    version,
    paramsSchema,
    def.row,
    sql,
    (trail, input) => {
      const paramRes = decodeParams(input, { onExcessProperty: "error" });
      if (Result.isFailure(paramRes)) {
        throw new TrailQueryError(
          "INVALID_PARAMS",
          `Query ${queryLabel} received invalid params: ${paramRes.failure.message}`,
          { query: queryLabel, cause: paramRes.failure },
        );
      }
      const bound = toSqlParams(paramRes.success, queryLabel);
      const rawRows = executeTrailSelect(trail, sql, queryLabel, bound);
      return decodeRows(rawRows, decodeRow, queryLabel);
    },
  );
}
