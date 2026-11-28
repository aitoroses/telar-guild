import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export const TRAIL_FACT_COLUMNS = [
  "seq",
  "id",
  "batch_id",
  "at_ms",
  "case_id",
  "spec_version",
  "source",
  "ref",
  "method",
  "kind",
  "payload",
] as const;

export type TrailFactColumn = (typeof TRAIL_FACT_COLUMNS)[number];

export type TrailQueryErrorCode =
  | "INVALID_QUERY_DEF"
  | "INVALID_TRAIL"
  | "INVALID_PARAMS"
  | "SQL_ERROR"
  | "ROW_DECODE_ERROR";

export interface TrailQueryErrorDetails {
  readonly query?: string;
  readonly rowIndex?: number;
  readonly cause?: unknown;
}

export class TrailQueryError extends Error {
  override readonly name: string = "TrailQueryError";
  readonly code: TrailQueryErrorCode;
  readonly query: string | undefined;
  readonly rowIndex: number | undefined;
  constructor(code: TrailQueryErrorCode, message: string, details?: TrailQueryErrorDetails) {
    super(message, details?.cause !== undefined ? { cause: details.cause } : undefined);
    this.code = code;
    this.query = details?.query;
    this.rowIndex = details?.rowIndex;
  }
}

const trailDbSet = new WeakSet<object>();

class TrailDb {
  readonly #db: DatabaseSync;
  readonly #path: string;
  #closed = false;
  constructor(trailPath: string, db: DatabaseSync) {
    this.#path = trailPath;
    this.#db = db;
    trailDbSet.add(this);
  }
  get path(): string {
    return this.#path;
  }
  close(): void {
    if (!this.#closed) {
      this.#closed = true;
      this.#db.close();
    }
  }
  runSelect(
    sql: string,
    queryLabel: string,
    params?: Record<string, SQLInputValue>,
  ): readonly Record<string, unknown>[] {
    if (this.#closed) {
      throw new TrailQueryError("INVALID_TRAIL", `Trail database ${this.#path} is already closed`, {
        query: queryLabel,
      });
    }
    try {
      const stmt = this.#db.prepare(sql);
      const rawRows = params !== undefined ? stmt.all(params) : stmt.all();
      return rawRows.map((row) => ({ ...row }));
    } catch (err: unknown) {
      throw new TrailQueryError(
        "SQL_ERROR",
        `Query ${queryLabel} failed on ${this.#path}: ${err instanceof Error ? err.message : String(err)}`,
        { query: queryLabel, cause: err },
      );
    }
  }
}

export type { TrailDb };

export function isTrailDb(value: unknown): value is TrailDb {
  return typeof value === "object" && value !== null && trailDbSet.has(value);
}

function assertTrailSchema(db: DatabaseSync, trailPath: string): void {
  const tableRows = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('spec_artifacts', 'facts')",
    )
    .all();
  const tableNames = new Set<string>();
  for (const row of tableRows) {
    const name = row["name"];
    if (typeof name === "string") {
      tableNames.add(name);
    }
  }
  if (!tableNames.has("spec_artifacts") || !tableNames.has("facts")) {
    throw new TrailQueryError(
      "INVALID_TRAIL",
      `SQLite file ${trailPath} is missing required telar trail tables (spec_artifacts, facts)`,
    );
  }
  const colRows = db.prepare("PRAGMA table_info(facts)").all();
  const colNames = new Set<string>();
  for (const row of colRows) {
    const name = row["name"];
    if (typeof name === "string") {
      colNames.add(name);
    }
  }
  const missing = TRAIL_FACT_COLUMNS.filter((col) => !colNames.has(col));
  if (missing.length > 0) {
    throw new TrailQueryError(
      "INVALID_TRAIL",
      `SQLite file ${trailPath} facts table is missing required columns: ${missing.join(", ")}`,
    );
  }
}

export function openTrail(trailPath: string): TrailDb {
  if (trailPath.trim().length === 0) {
    throw new TrailQueryError("INVALID_TRAIL", "Trail path must be non-empty");
  }
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(trailPath, {
      readOnly: true,
      defensive: true,
      allowBareNamedParameters: true,
      allowUnknownNamedParameters: false,
    });
  } catch (err: unknown) {
    throw new TrailQueryError(
      "INVALID_TRAIL",
      `Failed to open trail SQLite ${trailPath}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  try {
    assertTrailSchema(db, trailPath);
  } catch (err: unknown) {
    db.close();
    throw err;
  }
  return new TrailDb(trailPath, db);
}

export function withTrail<A>(trailPath: string, fn: (trail: TrailDb) => A): A {
  const trail = openTrail(trailPath);
  try {
    return fn(trail);
  } finally {
    trail.close();
  }
}

export function executeTrailSelect(
  trail: TrailDb,
  sql: string,
  queryLabel: string,
  params?: Record<string, SQLInputValue>,
): readonly Record<string, unknown>[] {
  if (!isTrailDb(trail)) {
    throw new TrailQueryError("INVALID_TRAIL", "Expected a TrailDb produced by openTrail", {
      query: queryLabel,
    });
  }
  return trail.runSelect(sql, queryLabel, params);
}
