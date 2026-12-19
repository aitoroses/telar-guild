import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { improvementsDue } from "../index.ts";

const day = 86_400_000;
const sunday = Date.parse("2026-03-01T00:00:00Z");
const project = "alpha";
const repo = "alpha-svc";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE cases (id TEXT PRIMARY KEY, protocol TEXT, phase TEXT, state TEXT, data TEXT);
    CREATE TABLE facts (seq INTEGER PRIMARY KEY, case_id TEXT, kind TEXT, at_ms INTEGER, payload TEXT);
    CREATE TABLE clock (now_ms INTEGER);
  `);
  db.prepare("INSERT INTO clock VALUES (?)").run(sunday);
  const event = (id: string, kind: string, step = "") =>
    db
      .prepare("INSERT INTO facts(case_id,kind,at_ms,payload) SELECT ?,?,now_ms,? FROM clock")
      .run(id, kind, JSON.stringify({ step }));
  const open = (id: string, protocol: string, data: object) => {
    db.prepare("INSERT INTO cases VALUES (?, ?, 'open', 'open', ?)").run(
      id,
      protocol,
      JSON.stringify(data),
    );
    event(id, "case-opened");
  };
  const end = (id: string, state = "closed") => {
    db.prepare("UPDATE cases SET state = ?, phase = 'closed' WHERE id = ?").run(state, id);
    event(id, "case-closed");
  };
  open("a", "area", {
    improvementSchedules: [
      { project, repo: "", modes: ["retro"], everyOutcomes: 2, cadence: "weekly" },
      { project, repo, modes: ["weeds"], everyOutcomes: 2, cadence: "none" },
      { project, repo, modes: ["shape", "verify"], everyOutcomes: 0, cadence: "weekly" },
    ],
  });
  const merge = (id: string, selected = repo) => {
    open(id, "outcome", { project, repo: selected });
    event(id, "step-taken", "merged");
  };
  return {
    open,
    end,
    merge,
    event,
    advance: (days: number) => db.prepare("UPDATE clock SET now_ms = now_ms + ?").run(day * days),
    due: () =>
      db
        .prepare(improvementsDue.sql)
        .all()
        .map((row) => [row["mode"], row["activity"]]),
    [Symbol.dispose]: () => db.close(),
  };
}

describe("improvements-due", () => {
  it("uses only new closed outcomes since the last full retro started even on a tied clock", () => {
    using trail = fixture();
    trail.merge("first", "other");
    trail.end("first");
    trail.open("targeted", "retro", { project, mode: "retro", targetOutcome: "first" });
    trail.advance(1);
    expect(trail.due()).toEqual([]);
    trail.end("targeted");
    expect(trail.due()).toEqual([["retro", 1]]);
    trail.open("run", "retro", { project, mode: "retro" });
    trail.merge("second", "other");
    trail.end("second");
    expect(trail.due()).toEqual([]);
    trail.end("run");
    expect(trail.due()).toEqual([]);
    trail.merge("third", "other");
    trail.end("third");
    expect(trail.due()).toEqual([["retro", 2]]);
    trail.advance(7);
    expect(trail.due()).toEqual([["retro", 2]]);
  });

  it("rotates one layer per active week and keeps a separate counter for weeds", () => {
    using trail = fixture();
    trail.advance(1);
    expect(trail.due()).toEqual([]);
    trail.merge("one");
    trail.event("one", "step-taken", "merged");
    trail.merge("other", "other");
    expect(trail.due()).toEqual([["shape", 1]]);
    trail.open("challenge", "garden", { project, repo, mode: "challenge" });
    expect(trail.due()).toEqual([]);
    trail.end("challenge");
    trail.merge("two");
    expect(trail.due()).toEqual([["shape", 2]]);
    trail.open("shape", "garden", { project, repo, mode: "shape" });
    trail.end("shape");
    expect(trail.due()).toEqual([["weeds", 2]]);
    trail.open("weeds", "garden", { project, repo, mode: "weeds" });
    trail.end("weeds");
    trail.advance(7);
    expect(trail.due()).toEqual([]);
    trail.merge("three");
    expect(trail.due()).toEqual([["verify", 1]]);
    trail.open("cancelled", "garden", { project, repo, mode: "verify" });
    trail.end("cancelled", "cancelled");
    expect(trail.due()).toEqual([["verify", 1]]);
  });
});
