import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closedInvestigationCosts, investigationCost } from "../modules/queries/index.ts";

// Compares investigation-cost on origin/main with the same view on this checkout, on one priced
// synthetic trail: 12 closed runs, a unique opening turn for each, per-run turns and SHARED
// chief turns that serve the area and two runs each. Every run must decode to identical fields on
// base and head, and the batch view must equal the individual one. Warm timings alternate.
// Usage: node scripts/compare-investigation-cost.ts [sharedTurns=4000] [pairs=5]
const shared = Number(process.argv[2] ?? 4000);
const pairs = Number(process.argv[3] ?? 5);
const RUNS = 12;
const root = path.resolve(import.meta.dirname, "..");
const baseFile = path.join(root, "modules/queries/lib/investigation-cost-base.tmp.ts");
const pad = (n: number): string => String(n).padStart(2, "0");
const med = (xs: number[]): number => xs.toSorted((x, y) => x - y)[xs.length >> 1] ?? 0;
const range = (xs: number[]): string =>
  `${Math.min(...xs).toFixed(0)}..${Math.max(...xs).toFixed(0)}`;
const source = execFileSync(
  "git",
  ["show", "origin/main:modules/queries/lib/investigation-cost.ts"],
  {
    cwd: root,
    encoding: "utf8",
  },
);
writeFileSync(baseFile, `${source}\nconsole.log(JSON.stringify(investigationCost.sql));\n`);
try {
  const base = { sql: String(JSON.parse(execFileSync("node", [baseFile], { encoding: "utf8" }))) };
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE clock (now_ms INTEGER);INSERT INTO clock VALUES(1000);
    CREATE TABLE spec_artifacts (cases_hash TEXT PRIMARY KEY, canonical_json TEXT);
    CREATE TABLE cases (id TEXT PRIMARY KEY, protocol TEXT, parent TEXT, state TEXT, phase TEXT, data TEXT);
    CREATE TABLE facts (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at_ms INTEGER, kind TEXT, case_id TEXT,
      spec_version TEXT, payload TEXT, source TEXT, ref TEXT, batch_id TEXT);
  `);
  const fact = (
    id: string,
    kind: string,
    caseId: string | null,
    payload: object,
    batch: string | null = null,
  ) =>
    db
      .prepare("INSERT INTO facts VALUES (NULL, ?, 1000, ?, ?, 'spec', ?, NULL, NULL, ?)")
      .run(id, kind, caseId, JSON.stringify(payload), batch);
  const open = (
    id: string,
    protocol: string,
    data: object,
    parent: string | null,
    closed = false,
  ) => {
    db.prepare("INSERT INTO cases VALUES (?, ?, ?, ?, ?, ?)").run(
      id,
      protocol,
      parent,
      closed ? "closed" : "active",
      closed ? "closed" : "open",
      JSON.stringify(data),
    );
    fact(`open-${id}`, "case-opened", id, { protocol, data, parent });
  };
  const turn = (
    id: string,
    seat: string,
    cases: string[],
    readings: object,
    scope = "turn",
    at = 0,
  ) =>
    fact(id, "work-recorded", null, {
      seat_id: seat,
      cases,
      started_at: new Date(at).toISOString(),
      ended_at: new Date(at + 2000).toISOString(),
      evidence: { readingsScope: scope, readings },
    });
  const meta = { project: "alpha", repo: "service", title: "Study" };
  open("area", "area", {}, null);
  fact("chief-bound", "seat-bound", null, { seat_id: "chief", role: "chief-of-staff" });
  const runs: string[] = [];
  for (let i = 1; i <= RUNS; i++) {
    const run = `r${pad(i)}`;
    runs.push(run);
    fact(
      `answer-${run}`,
      "answer-recorded",
      "area",
      { role: "chief-of-staff", seat_id: `c${i}` },
      `b${i}`,
    );
    open(
      run,
      i % 2 ? "garden" : "retro",
      { ...meta, mode: "garden", directed: i % 3 === 0, proposals: [] },
      "area",
      true,
    );
    db.prepare("UPDATE facts SET batch_id=? WHERE id=?").run(`b${i}`, `open-${run}`);
    open(`br${i}`, "conversation", { improvementRun: run }, "area");
    open(`ch${i}`, "improvement", { run }, "area");
    open(`o${i}`, "outcome", meta, `ch${i}`);
    fact(`bc${i}`, "seat-bound", null, { seat_id: `c${i}`, role: "chief-of-staff" });
    fact(`bg${i}`, "seat-bound", null, { seat_id: `g${i}`, role: i % 2 ? "gardener" : "retro" });
    fact(`bb${i}`, "seat-bound", null, { seat_id: `b${i}`, role: "builder" });
  }
  for (let i = 1; i <= RUNS; i++) {
    turn(`opening${i}`, `c${i}`, ["area"], { usd: i / 4 });
    turn(
      `own${i}`,
      `g${i}`,
      [runs[i - 1] ?? ""],
      i % 4 === 0 ? { "analyst.usd": 0.5 } : { usd: 1 + i / 8 },
    );
    turn(`cum${i}`, `g${i}`, [runs[i - 1] ?? ""], { usd: 50 }, "cumulative");
    turn(`unpriced${i}`, `b${i}`, [`o${i}`], i % 5 === 0 ? {} : { usd: 2 });
  }
  for (let k = 0; k < shared; k++) {
    const a = k % RUNS;
    const b = (k * 7 + 3) % RUNS;
    turn(
      `shared${k}`,
      "chief",
      ["area", runs[a] ?? "", runs[b] ?? "", `br${a + 1}`],
      { usd: ((k % 9) + 1) / 10 },
      "turn",
      10_000,
    );
  }
  const cols = [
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
  const decode = (sql: string, args: Record<string, string>) =>
    db
      .prepare(sql)
      .all(args)
      .map((row) => JSON.stringify(cols.map((c) => row[c] ?? null)));
  let differences = 0;
  let priced = 0;
  const headBatch = new Map(
    db
      .prepare(closedInvestigationCosts.sql)
      .all()
      .map((row) => [String(row["run"]), JSON.stringify(cols.map((c) => row[c] ?? null))]),
  );
  for (const run of runs) {
    const was = decode(base.sql, { case: run });
    const now = decode(investigationCost.sql, { case: run });
    if (JSON.stringify(was) !== JSON.stringify(now)) differences++;
    if (JSON.stringify(now) !== JSON.stringify([headBatch.get(run)])) differences++;
    if (db.prepare(investigationCost.sql).get({ case: run })?.["wholeTurnsUsd"] != null) priced++;
  }
  console.log(`trail: ${RUNS} closed runs, ${shared + RUNS * 4} turns (${shared} shared)`);
  console.log(
    `runs compared: ${runs.length}, priced: ${priced}, batch rows: ${headBatch.size}, differences: ${differences}`,
  );
  const planLines = (sql: string) => db.prepare("EXPLAIN QUERY PLAN " + sql).all().length;
  console.log(
    `EXPLAIN QUERY PLAN lines: base ${planLines(base.sql)} head ${planLines(investigationCost.sql)}`,
  );
  const time = (sql: string): number => {
    const stmt = db.prepare(sql);
    const t0 = performance.now();
    for (const run of runs) stmt.all({ case: run });
    return performance.now() - t0;
  };
  for (const sql of [base.sql, investigationCost.sql]) time(sql);
  const b: number[] = [];
  const h: number[] = [];
  for (let i = 0; i < pairs; i++) {
    const order = i % 2 === 0 ? ["base", "head"] : ["head", "base"];
    for (const which of order)
      (which === "base" ? b : h).push(time(which === "base" ? base.sql : investigationCost.sql));
    console.log(
      `pair ${i + 1} (${order.join("/")}): base=${(b[i] ?? 0).toFixed(0)} ms head=${(h[i] ?? 0).toFixed(0)} ms for ${RUNS} single-run reads`,
    );
  }
  console.log(
    `base median=${med(b).toFixed(0)} range=${range(b)}; head median=${med(h).toFixed(0)} range=${range(h)}`,
  );
  const steady = med(h) <= med(b) * 1.05;
  console.log(`head median within 5% of the base median: ${steady}`);
  if (differences > 0 || !steady) process.exit(1);
} finally {
  rmSync(baseFile, { force: true });
}
