import { DatabaseSync } from "node:sqlite";
import { onTestFinished } from "vitest";

type Fields = Readonly<Record<string, unknown>>;

// Match the tables Telar exposes to views. Timestamps intentionally tie so only
// the fact sequence can establish the retro boundary and the order of turns.
export function contextTrail(): {
  db: DatabaseSync;
  fact: (id: string, kind: string, caseId: string | null, payload: Fields) => void;
  open: (id: string, protocol: string, data: Fields, parent?: string | null) => void;
  close: (id: string) => void;
} {
  const db = new DatabaseSync(":memory:");
  onTestFinished(() => db.close());
  db.exec(`
    CREATE TABLE clock (now_ms INTEGER);INSERT INTO clock VALUES(1000);
    CREATE TABLE spec_artifacts (cases_hash TEXT PRIMARY KEY, canonical_json TEXT);
    CREATE TABLE cases (id TEXT PRIMARY KEY, protocol TEXT, parent TEXT, state TEXT, phase TEXT, data TEXT);
    CREATE TABLE facts (
      seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at_ms INTEGER, kind TEXT, case_id TEXT,
      spec_version TEXT, payload TEXT, source TEXT, ref TEXT, batch_id TEXT
    );
  `);
  const fact = (id: string, kind: string, caseId: string | null, payload: Fields) => {
    db.prepare("INSERT INTO facts VALUES (NULL, ?, 1000, ?, ?, 'spec', ?, NULL, NULL, NULL)").run(
      id,
      kind,
      caseId,
      JSON.stringify(payload),
    );
  };
  const open = (id: string, protocol: string, data: Fields, parent: string | null = null) => {
    db.prepare("INSERT INTO cases VALUES (?, ?, ?, 'active', 'open', ?)").run(
      id,
      protocol,
      parent,
      JSON.stringify(data),
    );
    fact(`open-${id}`, "case-opened", id, { protocol, data, parent });
  };
  const close = (id: string) => {
    db.prepare("UPDATE cases SET state='closed', phase='closed' WHERE id=?").run(id);
    fact(`close-${id}`, "case-closed", id, { state: "closed" });
  };
  return { db, fact, open, close };
}
