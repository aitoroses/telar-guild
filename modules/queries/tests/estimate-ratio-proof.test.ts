import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ESTIMATE_RATIO_SQL } from "../index.ts";

// Proof from the order: estimate-ratio reads prodChangedLines on new trails and still computes
// from changedLines on historical trails.

function trailDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE facts (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL,
      id TEXT NOT NULL UNIQUE,
      at_ms INTEGER NOT NULL,
      kind TEXT NOT NULL,
      case_id TEXT,
      spec_version TEXT NOT NULL,
      source TEXT NOT NULL,
      ref TEXT,
      method TEXT NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
  `);
  return db;
}

function addOutcome(
  db: DatabaseSync,
  caseId: string,
  at: number,
  estimatedLines: number,
  built: Readonly<Record<string, unknown>>,
): void {
  const insert = db.prepare(
    `INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload)
     VALUES ('b1', ?, ?, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
  );
  const add = (n: number, kind: string, payload: Readonly<Record<string, unknown>>) =>
    insert.run(`${caseId}-f${String(n)}`, at + n, kind, caseId, JSON.stringify(payload));
  add(0, "case-opened", { protocol: "outcome", data: { project: "alpha" } });
  add(1, "answer-recorded", {
    seat_id: "s-arch",
    shape: "outcome-design",
    payload: { estimatedLines },
  });
  add(2, "answer-recorded", {
    seat_id: "s-build",
    shape: "outcome-build-result",
    payload: { _tag: "Built", decisions: [], repo: "alpha-svc", head: `${caseId}-head`, ...built },
  });
}

describe("estimate-ratio proof", () => {
  it("divides production lines by the estimate on new trails and changedLines on old ones", () => {
    const db = trailDb();
    try {
      addOutcome(db, "c-old", 1_000, 200, { changedLines: 300, removedLines: 10 });
      addOutcome(db, "c-new", 2_000, 400, {
        prodChangedLines: 200,
        totalChangedLines: 1000,
        removedLines: 10,
        realStartCheck: { command: "just check", result: "passed" },
      });
      const insert = db.prepare(
        `INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload)
         VALUES ('b1', ?, ?, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
      );
      insert.run(
        "c-tagged-f0",
        3_000,
        "case-opened",
        "c-tagged",
        JSON.stringify({ protocol: "outcome", data: { project: "alpha" } }),
      );
      insert.run(
        "c-tagged-f1",
        3_001,
        "answer-recorded",
        "c-tagged",
        JSON.stringify({
          seat_id: "s-arch",
          shape: "outcome-design",
          payload: { _tag: "Design", estimatedLines: 500 },
        }),
      );
      // An Await recorded on outcome-design has no estimatedLines and must not shadow Design.
      insert.run(
        "c-tagged-f2",
        3_002,
        "answer-recorded",
        "c-tagged",
        JSON.stringify({
          seat_id: "s-arch",
          shape: "outcome-design",
          payload: { _tag: "Await", cases: ["c-other"], reason: "Waiting", decisions: [] },
        }),
      );
      insert.run(
        "c-tagged-f3",
        3_003,
        "answer-recorded",
        "c-tagged",
        JSON.stringify({
          seat_id: "s-build",
          shape: "outcome-build-result",
          payload: {
            _tag: "Built",
            decisions: [],
            repo: "alpha-svc",
            head: "c-tagged-head",
            prodChangedLines: 250,
            totalChangedLines: 500,
            removedLines: 10,
            realStartCheck: { command: "just check", result: "passed" },
          },
        }),
      );
      const rows = db.prepare(ESTIMATE_RATIO_SQL).all();
      const byCase = Object.fromEntries(rows.map((r) => [String(r["case"]), r["value"]]));
      expect(byCase).toEqual({ "c-old": 1.5, "c-new": 0.5, "c-tagged": 0.5 });
    } finally {
      db.close();
    }
  });
});
