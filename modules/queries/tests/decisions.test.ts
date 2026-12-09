import { DatabaseSync } from "node:sqlite";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { DecisionRowSchema, decisions } from "../index.ts";

// Cases opened before decisions became typed keep their spec version and keep appending
// {operation, outcome, rationale, class}. The query reads them next to new records.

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

function add(
  db: DatabaseSync,
  batch: string,
  id: string,
  kind: string,
  caseId: string | null,
  payload: Readonly<Record<string, unknown>>,
): void {
  db.prepare(
    `INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload)
     VALUES (?, ?, 1000, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
  ).run(batch, id, kind, caseId, JSON.stringify(payload));
}

function decisionsOn(
  db: DatabaseSync,
  batch: string,
  answer: string,
  value: Readonly<Record<string, unknown>>,
): void {
  add(db, batch, answer, "answer-recorded", "c-1", { seat_id: "s-cos", shape: "t", payload: {} });
  add(db, batch, `${answer}-data`, "case-data-recorded", "c-1", {
    field: "decisions",
    mode: "append",
    value,
  });
}

describe("decisions query", () => {
  it("reads an old record's rationale as why, with the answer fact's id and the seat's role", () => {
    const db = trailDb();
    try {
      add(db, "b0", "f-1", "seat-bound", null, { seat_id: "s-cos", role: "chief-of-staff" });
      decisionsOn(db, "b1", "f-2", {
        operation: { _tag: "SetPriority", project: "beta", level: "high" },
        outcome: "approve",
        rationale: "Prioritize beta reliability",
        class: "decide-as-user",
      });
      decisionsOn(db, "b2", "f-3", {
        fact: "f-3",
        role: "lead",
        decisions: [
          { decision: "Keep the v1 shim", why: "Two suites still use v1", evidence: [] },
          {
            decision: "Drop the shim next cycle",
            why: "Suites move this week",
            evidence: [{ kind: "pr", id: "42", title: "Move suites" }],
            supersedes: "f-2#0",
          },
        ],
      });
      decisionsOn(db, "b3", "f-4", { fact: "f-4", role: "lead", decisions: [] });

      expect(db.prepare(decisions.sql).all({ case: "c-1" })).toEqual([
        {
          ts: 1000,
          case: "c-1",
          role: "lead",
          id: "f-3#1",
          decision: "Drop the shim next cycle",
          why: "Suites move this week",
          evidence: '[{"kind":"pr","id":"42","title":"Move suites"}]',
          supersedes: "f-2#0",
        },
        {
          ts: 1000,
          case: "c-1",
          role: "lead",
          id: "f-3#0",
          decision: "Keep the v1 shim",
          why: "Two suites still use v1",
          evidence: "[]",
          supersedes: null,
        },
        {
          ts: 1000,
          case: "c-1",
          role: "chief-of-staff",
          id: "f-2#0",
          decision: "approve SetPriority",
          why: "Prioritize beta reliability",
          evidence: "[]",
          supersedes: null,
        },
      ]);
    } finally {
      db.close();
    }
  });

  it("orders newest first so a bounded 3-row section surfaces recent decisions over earlier ones", () => {
    const db = trailDb();
    try {
      decisionsOn(db, "b1", "f-1", {
        fact: "f-1",
        role: "chief-of-staff",
        decisions: [
          { decision: "Decision 1 oldest", why: "Initial choice", evidence: [] },
          { decision: "Decision 2 second", why: "Second choice", evidence: [] },
        ],
      });
      decisionsOn(db, "b2", "f-2", {
        fact: "f-2",
        role: "architect",
        decisions: [{ decision: "Decision 3 third", why: "Design choice", evidence: [] }],
      });
      decisionsOn(db, "b3", "f-3", {
        fact: "f-3",
        role: "lead",
        decisions: [
          {
            decision: "Decision 4 newest",
            why: "Supersedes the initial choice",
            evidence: [],
            supersedes: "f-1#0",
          },
        ],
      });

      const rows = db
        .prepare(decisions.sql)
        .all({ case: "c-1" })
        .map((row) => Schema.decodeUnknownSync(DecisionRowSchema)(row));
      expect(rows.map((r) => [r.id, r.decision])).toEqual([
        ["f-3#0", "Decision 4 newest"],
        ["f-2#0", "Decision 3 third"],
        ["f-1#1", "Decision 2 second"],
        ["f-1#0", "Decision 1 oldest"],
      ]);
      expect(rows.slice(0, 3).map((r) => r.decision)).toEqual([
        "Decision 4 newest",
        "Decision 3 third",
        "Decision 2 second",
      ]);
    } finally {
      db.close();
    }
  });

  it("keeps an old record with role null once the answering seat's binding leaves the seated view", () => {
    // A seated view keeps the case's facts but drops seat-bound facts of closed seats.
    const db = trailDb();
    try {
      decisionsOn(db, "b1", "f-2", {
        operation: { _tag: "SetPriority", project: "beta", level: "high" },
        outcome: "approve",
        rationale: "Prioritize beta reliability",
        class: "decide-as-user",
      });

      const rows = db.prepare(decisions.sql).all({ case: "c-1" });
      expect(rows.map((row) => Schema.decodeUnknownSync(DecisionRowSchema)(row))).toEqual([
        {
          ts: 1000,
          case: "c-1",
          role: null,
          id: "f-2#0",
          decision: "approve SetPriority",
          why: "Prioritize beta reliability",
          evidence: [],
          supersedes: null,
        },
      ]);
    } finally {
      db.close();
    }
  });
});
