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
 * The full decoded rows of a measure query, for a trail proof: one row per line, cells in the
 * order measure, value, at, case, project, repo, role, seat, keyKind, key, model, account, runtime,
 * with `-` for null. `specVersion` is the scenario spec's cases hash, the same on every row.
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
      const entries = COLUMNS.map((column, i): [string, MeasureCell] => {
        const cell = cells[i] ?? "-";
        if (cell === "-") return [column, null];
        return [column, NUMERIC.has(column) ? Number(cell) : cell];
      });
      return Object.freeze({ ...Object.fromEntries(entries), specVersion });
    });
}
