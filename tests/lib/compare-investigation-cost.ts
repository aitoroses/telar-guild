import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closedInvestigationCosts, investigationCost } from "../../modules/queries/index.ts";
import { REPO_ROOT } from "./host-harness.ts";

// One priced synthetic trail: 12 closed runs, a unique opening turn for each, per-run turns (known,
// analyst-only, cumulative, unpriced) and SHARED chief turns that serve the area and two runs.
// `investigation-cost` on origin/main must decode to the same fields as on this checkout for
// every run, and `closed-investigation-costs` must equal it. Used by tests/investigation-cost-parity.test.ts
// and scripts/compare-investigation-cost.sh.

const RUNS = 12;
const COLUMNS = [
  "run",
  "turns",
  "unknownTurns",
  "sharedTurns",
  "linkedUsd",
  "wholeTurnsUsd",
  "investigatorUsd",
  "chiefUsd",
  "otherUsd",
] as const;
type Fields = Readonly<Record<string, unknown>>;
type Params = Readonly<Record<string, string>>;

export const runIds: readonly string[] = Array.from(
  { length: RUNS },
  (_, i) => `r${String(i + 1).padStart(2, "0")}`,
);

export function baseInvestigationSql(): string {
  const file = path.join(REPO_ROOT, "modules/queries/lib/investigation-cost-base.tmp.ts");
  const source = execFileSync(
    "git",
    ["show", "origin/main:modules/queries/lib/investigation-cost.ts"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  writeFileSync(file, `${source}\nconsole.log(JSON.stringify(investigationCost.sql));\n`);
  try {
    return String(JSON.parse(execFileSync("node", [file], { encoding: "utf8" })));
  } finally {
    rmSync(file, { force: true });
  }
}

export function pricedTrail(db: DatabaseSync, shared: number): void {
  db.exec(`
    CREATE TABLE clock (now_ms INTEGER);INSERT INTO clock VALUES(1000);
    CREATE TABLE spec_artifacts (cases_hash TEXT PRIMARY KEY, canonical_json TEXT);
    CREATE TABLE cases (id TEXT PRIMARY KEY, protocol TEXT, parent TEXT, state TEXT, phase TEXT, data TEXT);
    CREATE TABLE facts (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at_ms INTEGER, kind TEXT, case_id TEXT,
      spec_version TEXT, payload TEXT, source TEXT, ref TEXT, batch_id TEXT);
  `);
  const fact = (id: string, kind: string, caseId: string | null, payload: Fields, batch?: string) =>
    db
      .prepare("INSERT INTO facts VALUES (NULL, ?, 1000, ?, ?, 'spec', ?, NULL, NULL, ?)")
      .run(id, kind, caseId, JSON.stringify(payload), batch ?? null);
  const open = (
    id: string,
    protocol: string,
    data: Fields,
    parent: string | null,
    done = false,
  ) => {
    const state = done ? "closed" : "active";
    db.prepare("INSERT INTO cases VALUES (?, ?, ?, ?, ?, ?)").run(
      id,
      protocol,
      parent,
      state,
      done ? "closed" : "open",
      JSON.stringify(data),
    );
    fact(`open-${id}`, "case-opened", id, { protocol, data, parent });
  };
  const turn = (id: string, seat: string, cases: string[], readings: Fields, scope = "turn") =>
    fact(id, "work-recorded", null, {
      seat_id: seat,
      cases,
      started_at: new Date(scope === "shared" ? 10_000 : 0).toISOString(),
      ended_at: new Date(scope === "shared" ? 12_000 : 2000).toISOString(),
      evidence: { readingsScope: scope === "shared" ? "turn" : scope, readings },
    });
  const meta = { project: "alpha", repo: "service", title: "Study" };
  open("area", "area", {}, null);
  fact("chief-bound", "seat-bound", null, { seat_id: "chief", role: "chief-of-staff" });
  runIds.forEach((run, index) => {
    const i = index + 1;
    fact(`answer-${run}`, "answer-recorded", "area", {
      role: "chief-of-staff",
      seat_id: `c${i}`,
    });
    open(run, i % 2 ? "garden" : "retro", { ...meta, mode: "garden", proposals: [] }, "area", true);
    db.prepare("UPDATE facts SET batch_id=? WHERE id IN (?, ?)").run(
      `b${i}`,
      `answer-${run}`,
      `open-${run}`,
    );
    open(`br${i}`, "conversation", { improvementRun: run }, "area");
    open(`ch${i}`, "improvement", { run }, "area");
    open(`o${i}`, "outcome", meta, `ch${i}`);
    fact(`bc${i}`, "seat-bound", null, { seat_id: `c${i}`, role: "chief-of-staff" });
    fact(`bg${i}`, "seat-bound", null, { seat_id: `g${i}`, role: i % 2 ? "gardener" : "retro" });
    fact(`bb${i}`, "seat-bound", null, { seat_id: `b${i}`, role: "builder" });
  });
  runIds.forEach((run, index) => {
    const i = index + 1;
    turn(`opening${i}`, `c${i}`, ["area"], { usd: i / 4 });
    turn(`own${i}`, `g${i}`, [run], i % 4 === 0 ? { "analyst.usd": 0.5 } : { usd: 1 + i / 8 });
    turn(`cum${i}`, `g${i}`, [run], { usd: 50 }, "cumulative");
    turn(`unpriced${i}`, `b${i}`, [`o${i}`], i % 5 === 0 ? {} : { usd: 2 });
  });
  for (let k = 0; k < shared; k++) {
    const a = k % RUNS;
    const b = (k * 7 + 3) % RUNS;
    const cases = ["area", runIds[a] ?? "", runIds[b] ?? "", `br${a + 1}`];
    turn(`shared${k}`, "chief", cases, { usd: ((k % 9) + 1) / 10 }, "shared");
  }
}

const decode = (rows: readonly Fields[]): readonly string[] =>
  rows.map((row) => JSON.stringify(COLUMNS.map((column) => row[column] ?? null)));

export interface Parity {
  readonly runs: number;
  readonly priced: number;
  readonly batchRows: number;
  readonly differences: readonly string[];
  readonly planLines: { readonly base: number; readonly head: number };
}

export function compareParity(db: DatabaseSync, baseSql: string): Parity {
  const batch = new Map(
    db
      .prepare(closedInvestigationCosts.sql)
      .all()
      .map((row) => [String(row["run"]), decode([row])[0]]),
  );
  const differences: string[] = [];
  let priced = 0;
  for (const run of runIds) {
    const args: Params = { case: run };
    const was = decode(db.prepare(baseSql).all(args));
    const rows = db.prepare(investigationCost.sql).all(args);
    const now = decode(rows);
    if (JSON.stringify(was) !== JSON.stringify(now)) differences.push(`${run}: base differs`);
    if (JSON.stringify(now) !== JSON.stringify([batch.get(run)]))
      differences.push(`${run}: batch differs`);
    if (rows[0]?.["wholeTurnsUsd"] != null) priced++;
  }
  const plan = (sql: string): number => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().length;
  return {
    runs: runIds.length,
    priced,
    batchRows: batch.size,
    differences,
    planLines: { base: plan(baseSql), head: plan(investigationCost.sql) },
  };
}

// Command line, for scripts/compare-investigation-cost.sh:
//   build <dir> <shared>        write <dir>/trail.sqlite and <dir>/base.sql
//   parity <dir>                print the parity report as JSON
//   read <dir> base|head <reps> run the 12 single-run reads <reps> times
if (import.meta.main) {
  const [mode, dir = "", arg = "", reps = "1"] = process.argv.slice(2);
  const file = path.join(dir, "trail.sqlite");
  if (mode === "build") {
    const db = new DatabaseSync(file);
    pricedTrail(db, Number(arg));
    db.close();
    writeFileSync(path.join(dir, "base.sql"), baseInvestigationSql());
  } else {
    const db = new DatabaseSync(file, { readOnly: true });
    const baseSql = readFileSync(path.join(dir, "base.sql"), "utf8");
    if (mode === "parity") console.log(JSON.stringify(compareParity(db, baseSql)));
    else {
      const stmt = db.prepare(arg === "base" ? baseSql : investigationCost.sql);
      for (let r = 0; r < Number(reps); r++) for (const run of runIds) stmt.all({ case: run });
    }
    db.close();
  }
}
