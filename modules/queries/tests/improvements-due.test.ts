import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { improvementsDue, investigationProgress } from "../index.ts";

const day = 86_400_000;
const sunday = Date.parse("2026-03-01T00:00:00Z");
const project = "alpha";
const repo = "alpha-svc";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE cases (id TEXT PRIMARY KEY, protocol TEXT, phase TEXT, state TEXT, data TEXT, parent TEXT);
    CREATE TABLE facts (seq INTEGER PRIMARY KEY, case_id TEXT, kind TEXT, at_ms INTEGER, payload TEXT, spec_version TEXT DEFAULT 'next');
    CREATE TABLE spec_artifacts (cases_hash TEXT PRIMARY KEY, canonical_json TEXT);
    CREATE TABLE clock (now_ms INTEGER);
  `);
  db.prepare("INSERT INTO clock VALUES (?)").run(sunday);
  const event = (id: string, kind: string, step = "") =>
    db
      .prepare("INSERT INTO facts(case_id,kind,at_ms,payload) SELECT ?,?,now_ms,? FROM clock")
      .run(id, kind, JSON.stringify({ step }));
  const open = (id: string, protocol: string, data: object, parent: string | null = null) => {
    db.prepare("INSERT INTO cases VALUES (?, ?, 'open', 'open', ?, ?)").run(
      id,
      protocol,
      JSON.stringify(data),
      parent,
    );
    event(id, "case-opened");
  };
  const end = (id: string, state = "closed") => {
    db.prepare("UPDATE cases SET state = ?, phase = 'closed' WHERE id = ?").run(state, id);
    event(id, "case-closed");
  };
  open("a", "area", {
    area: "core",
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
    adopt(everyOutcomes: number) {
      const core = [
        { project, repo: "", modes: ["retro"], everyOutcomes, cadence: "none" },
        { project, repo, modes: ["garden"], everyOutcomes, cadence: "none" },
      ];
      const improvementSchedules = { byField: { values: { core } } };
      db.prepare("INSERT INTO spec_artifacts VALUES ('next', ?)").run(
        JSON.stringify({ protocols: { area: { engineManagedFields: { improvementSchedules } } } }),
      );
      event("a", "case-moved");
    },
    open,
    end,
    merge,
    event,
    notify() {
      const notice = {
        message_kind: "investigation-due",
        from_role: "investigation-notifier",
        to_role: "chief-of-staff",
        payload: { project, repo: "", mode: "retro" },
      };
      db.prepare(
        "INSERT INTO facts(case_id,kind,at_ms,payload) SELECT 'a','message-recorded',now_ms,? FROM clock",
      ).run(JSON.stringify(notice));
    },
    notifications: () =>
      db
        .prepare(improvementsDue.sql)
        .all()
        .map((row) => row["notified"]),
    progress: () => db.prepare(investigationProgress.sql).all(),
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
  it("counts down to delivery thresholds without adding suggestions or consuming a window", () => {
    using t = fixture();
    const empty = { case: "a", project, activity: 0, threshold: 2, remaining: 2, cadence: "none" };
    const retro = { ...empty, mode: "retro", repo: "" };
    const garden = { ...empty, mode: "garden", repo };
    expect(t.progress()).toEqual([{ ...retro, cadence: "weekly" }]);
    t.adopt(2);
    expect(t.progress()).toEqual([retro, garden]);
    t.merge("one");
    t.end("one");
    t.open("task", "garden", { project, repo, mode: "challenge" });
    const partial = { activity: 1, remaining: 1 };
    expect(t.progress()).toEqual([{ ...retro, ...partial }]);
    t.end("task");
    expect(t.progress()).toEqual([
      { ...retro, ...partial },
      { ...garden, ...partial },
    ]);
    expect(t.due()).toEqual([]);
    t.merge("two", "other");
    t.end("two");
    t.merge("three", "other");
    t.end("three");
    expect(t.progress()).toEqual([
      { ...retro, activity: 3, remaining: 0 },
      { ...garden, ...partial },
    ]);
    expect(t.due()).toEqual([["retro", 3]]);
    t.open("review", "retro", { project, mode: "retro" });
    t.end("review");
    expect(t.progress()).toEqual([retro, { ...garden, ...partial }]);
  });

  it("remembers a notice until the next successful window without hiding the duty from the chief", () => {
    using t = fixture();
    t.adopt(1);
    t.merge("one");
    t.end("one");
    expect(t.notifications()).toEqual([0, 0]);
    t.notify();
    expect(t.notifications()).toEqual([1, 0]);
    t.open("cancel", "retro", { project, mode: "retro" });
    t.end("cancel", "cancelled");
    expect(t.notifications()).toEqual([1, 0]);
    t.open("report", "retro", { project, mode: "retro" });
    t.merge("two");
    t.end("two");
    t.end("report");
    expect(t.notifications()).toEqual([0, 0]);
  });
  it("uses the adopted frequency and counts a successful split once when its root closes", () => {
    using t = fixture();
    t.adopt(1);
    t.open("failed", "outcome", { project, repo });
    t.end("failed", "abandoned");
    t.open("root", "outcome", { project });
    for (const id of ["one", "two"]) {
      t.open(id, "outcome", { project, repo, outcomeTier: "part" }, "root");
      t.end(id);
    }
    expect(t.due()).toEqual([]);
    t.end("root");
    expect(t.progress().map((row) => row["activity"])).toEqual([1, 1]);
    expect(t.due()).toEqual([
      ["retro", 1],
      ["garden", 1],
    ]);
    t.open("run", "garden", { project, repo, mode: "garden" });
    t.end("run");
    expect(t.due()).toEqual([["retro", 1]]);
    t.merge("third", "other");
    t.end("third");
    expect(t.due()).toEqual([["retro", 2]]);
  });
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
