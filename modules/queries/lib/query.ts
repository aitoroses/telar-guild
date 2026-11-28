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

class TrailQueryImpl<Row, P, Run> {
  readonly #name: QueryName;
  readonly version: QueryVersion;
  readonly params: P;
  readonly row: Schema.Decoder<Row>;
  readonly sql: string;
  readonly run: Run;
  constructor(
    name: QueryName,
    version: QueryVersion,
    params: P,
    row: Schema.Decoder<Row>,
    sql: string,
    run: Run,
  ) {
    this.#name = name;
    this.version = version;
    this.params = params;
    this.row = row;
    this.sql = sql;
    this.run = run;
    Object.freeze(this);
  }
  get name(): QueryName {
    return this.#name;
  }
}

export type TrailQuery<
  Row,
  Params extends SqlParamRecord | undefined = undefined,
> = Params extends SqlParamRecord
  ? TrailQueryImpl<Row, Schema.Decoder<Params>, (trail: TrailDb, params: Params) => readonly Row[]>
  : TrailQueryImpl<Row, undefined, (trail: TrailDb) => readonly Row[]>;

const SQL_TOKEN_RE =
  /\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*(?:"|$)|`(?:``|[^`])*(?:`|$)|\[[^\]]*(?:\]|$)|;|\?[0-9]*|[:@$][A-Za-z0-9_]+|[A-Za-z_][A-Za-z0-9_$]*|./g;

interface SqlSlot {
  readonly raw: string;
  readonly bare: string;
}

function inspectSql(sql: string): {
  readonly hasToken: boolean;
  readonly hasTrailingStatement: boolean;
  readonly slots: readonly SqlSlot[];
} {
  let hasToken = false;
  let seenSemicolon = false;
  const slotsByRaw = new Map<string, SqlSlot>();
  for (const [token] of sql.matchAll(SQL_TOKEN_RE)) {
    if (/^\s/.test(token) || token.startsWith("--") || token.startsWith("/*")) continue;
    if (token === ";") {
      if (!hasToken || seenSemicolon) {
        return { hasToken, hasTrailingStatement: true, slots: [...slotsByRaw.values()] };
      }
      seenSemicolon = true;
      continue;
    }
    if (seenSemicolon) {
      return { hasToken, hasTrailingStatement: true, slots: [...slotsByRaw.values()] };
    }
    hasToken = true;
    const first = token[0];
    if (
      (first === "?" || ((first === ":" || first === "@" || first === "$") && token.length > 1)) &&
      !slotsByRaw.has(token)
    ) {
      slotsByRaw.set(token, { raw: token, bare: token.slice(1) });
    }
  }
  return { hasToken, hasTrailingStatement: false, slots: [...slotsByRaw.values()] };
}

function toSqlParams(
  decoded: SqlParamRecord,
  slots: readonly SqlSlot[],
  queryLabel: string,
): Record<string, SQLInputValue> {
  const out: Record<string, SQLInputValue> = {};
  for (const [key, value] of Object.entries(decoded)) {
    const scalar =
      value === null ||
      typeof value === "string" ||
      (typeof value === "number" && Number.isFinite(value)) ||
      typeof value === "bigint";
    if (!scalar) {
      throw new TrailQueryError(
        "INVALID_PARAMS",
        `Query ${queryLabel} parameter "${key}" must be a SQLite scalar`,
        { query: queryLabel },
      );
    }
    out[key] = value;
  }
  for (const slot of slots) {
    const isBound =
      slot.raw !== "?" &&
      (Object.hasOwn(out, slot.raw) || (slot.bare.length > 0 && Object.hasOwn(out, slot.bare)));
    if (!isBound) {
      throw new TrailQueryError(
        "INVALID_PARAMS",
        `Query ${queryLabel} missing bound param for ${slot.raw}`,
        { query: queryLabel },
      );
    }
  }
  return out;
}

function parseQueryMeta(rawName: string, rawVersion: number, rawSql: string) {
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
  const label = `${nameRes.success}@${versionRes.success}`;
  const inspected = inspectSql(sql);
  if (!inspected.hasToken) {
    throw new TrailQueryError("INVALID_QUERY_DEF", `Query ${label} SQL must be non-empty`);
  }
  if (inspected.hasTrailingStatement) {
    throw new TrailQueryError(
      "INVALID_QUERY_DEF",
      `Query ${label} SQL must contain a single statement`,
    );
  }
  return { name: nameRes.success, version: versionRes.success, sql, slots: inspected.slots };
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
):
  | TrailQueryImpl<Row, undefined, (trail: TrailDb) => readonly Row[]>
  | TrailQueryImpl<
      Row,
      Schema.Decoder<Params>,
      (trail: TrailDb, params: Params) => readonly Row[]
    > {
  const { name, version, sql, slots } = parseQueryMeta(def.name, def.version, def.sql);
  const queryLabel = `${name}@${version}`;
  const decodeRow = Schema.decodeUnknownResult(def.row);
  if (def.params === undefined) {
    if (slots.length > 0) {
      throw new TrailQueryError(
        "INVALID_QUERY_DEF",
        `Query ${queryLabel} declares SQL slots (${slots.map((s) => s.raw).join(", ")}) without a params schema`,
        { query: queryLabel },
      );
    }
    return new TrailQueryImpl(name, version, undefined, def.row, sql, (trail: TrailDb) =>
      decodeRows(executeTrailSelect(trail, sql, queryLabel), decodeRow, queryLabel),
    );
  }
  const paramsSchema = def.params;
  const decodeParams = Schema.decodeUnknownResult(paramsSchema);
  return new TrailQueryImpl(
    name,
    version,
    paramsSchema,
    def.row,
    sql,
    (trail: TrailDb, input: Params) => {
      const paramRes = decodeParams(input, { onExcessProperty: "error" });
      if (Result.isFailure(paramRes)) {
        throw new TrailQueryError(
          "INVALID_PARAMS",
          `Query ${queryLabel} received invalid params: ${paramRes.failure.message}`,
          { query: queryLabel, cause: paramRes.failure },
        );
      }
      const bound = toSqlParams(paramRes.success, slots, queryLabel);
      return decodeRows(executeTrailSelect(trail, sql, queryLabel, bound), decodeRow, queryLabel);
    },
  );
}
