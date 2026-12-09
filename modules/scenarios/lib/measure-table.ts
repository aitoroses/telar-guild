import { VITAL_SIGN_CATALOG, type MeasureFamily } from "../../queries/index.ts";

const FAMILY_BY_MEASURE: ReadonlyMap<string, MeasureFamily> = new Map(
  VITAL_SIGN_CATALOG.map((entry) => [entry.name, entry.family]),
);

const COLUMNS = [
  "measure",
  "value",
  "at",
  "case",
  "project",
  "repo",
  "role",
  "seat",
  "keyKind",
  "key",
  "model",
  "account",
  "runtime",
] as const;

const NUMERIC: ReadonlySet<string> = new Set(["value", "at"]);

type MeasureCell = string | number | null;

/**
 * The full decoded rows of the vital-signs view, for a trail proof: one row per line, cells in the
 * order measure, value, at, case, project, repo, role, seat, keyKind, key, model, account, runtime,
 * with `-` for null. `family` is resolved from `VITAL_SIGN_CATALOG` and `specVersion` is the
 * scenario spec's cases hash, the same on every row.
 */
export function measureTable(
  specVersion: string,
  table: string,
): readonly Readonly<Record<string, MeasureCell>>[] {
  return table
    .trim()
    .split("\n")
    .map((line) => {
      const cells = line.trim().split(/\s+/);
      if (cells.length !== COLUMNS.length) {
        throw new Error(`measure table row needs ${String(COLUMNS.length)} cells: ${line}`);
      }
      const measure = cells[0] ?? "";
      const family = FAMILY_BY_MEASURE.get(measure);
      if (family === undefined) {
        throw new Error(`unknown measure in measure table: ${measure}`);
      }
      const entries = COLUMNS.map((column, i): [string, MeasureCell] => {
        const cell = cells[i] ?? "-";
        if (cell === "-") return [column, null];
        return [column, NUMERIC.has(column) ? Number(cell) : cell];
      });
      return Object.freeze({ family, ...Object.fromEntries(entries), specVersion });
    });
}
