import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { objectives } from "../index.ts";

const view = objectives({ outcome: { building: ["builder"] } });
const svc = { project: "alpha", repo: "service", title: "t" };

function trail() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE clock (now_ms INTEGER);INSERT INTO clock VALUES(1000);
   CREATE TABLE spec_artifacts (cases_hash TEXT PRIMARY KEY, canonical_json TEXT);
   CREATE TABLE cases (id TEXT PRIMARY KEY, protocol TEXT, parent TEXT, state TEXT, phase TEXT, data TEXT);
   CREATE TABLE facts (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at_ms INTEGER, kind TEXT, case_id TEXT, spec_version TEXT, payload TEXT, source TEXT, ref TEXT, batch_id TEXT);`);
  const fact = (id: string, kind: string, caseId: string) =>
    db
      .prepare("INSERT INTO facts VALUES (NULL,?,1000,?,?,'spec',?,NULL,NULL,NULL)")
      .run(id, kind, caseId, "{}");
  const open = (id: string, protocol: string, parent: string | null = null) => {
    db.prepare("INSERT INTO cases VALUES (?,?,?,'active','open',?)").run(
      id,
      protocol,
      parent,
      JSON.stringify(svc),
    );
    db.prepare(
      "INSERT INTO facts VALUES (NULL,?,1000,'case-opened',?,'spec',?,NULL,NULL,NULL)",
    ).run(`open-${id}`, id, JSON.stringify({ protocol, data: svc, parent }));
  };
  const set = (id: string, state: string, phase?: string) =>
    db
      .prepare("UPDATE cases SET state=?,phase=COALESCE(?,phase) WHERE id=?")
      .run(state, phase ?? null, id);
  const rows = () =>
    db
      .prepare(view.sql)
      .all()
      .map((row) => {
        const checked = view.row["~standard"].validate(row);
        if (!("value" in checked)) throw new Error(JSON.stringify(checked));
        return checked.value;
      });
  return { fact, open, set, rows, row: (root: string) => rows().find((r) => r.root === root) };
}

describe("objectives stopCase", () => {
  it("A: a cancelled attempt with later activity names the undelivered parent", () => {
    const t = trail();
    t.open("M", "improvement");
    t.open("a", "outcome", "M");
    t.set("a", "shaped", "cancelled");
    t.fact("cx", "case-cancelled", "a");
    t.fact("act", "action-completed", "a");
    t.set("M", "undelivered");
    const row = t.row("a");
    expect(row).toMatchObject({
      stopCase: "M",
      next: "final stop (undelivered)",
      evidence: "act",
    });
    expect(view.row["~standard"].validate({ ...row, stopCase: 7 })).toHaveProperty("issues");
  });

  it("B: an escalation-closed attempt with a later seat closure names the parent", () => {
    const t = trail();
    t.open("M", "improvement");
    t.open("b", "outcome", "M");
    t.set("b", "escalation-closed", "closed");
    t.fact("cl", "case-closed", "b");
    t.fact("seat", "seat-closed", "b");
    t.set("M", "undelivered", "closed");
    expect(t.row("b")).toMatchObject({
      stopCase: "M",
      next: "final stop (undelivered)",
      evidence: "seat",
    });
  });

  it("C: an open retry beside a cancelled original has no stopCase", () => {
    const t = trail();
    t.open("M", "improvement");
    t.open("a", "outcome", "M");
    t.set("a", "shaped", "cancelled");
    t.fact("cx", "case-cancelled", "a");
    t.open("retry", "outcome", "M");
    t.set("M", "undelivered");
    const rows = t.rows();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.stopCase).toBeNull();
      expect(r.next).not.toBe("final stop (undelivered)");
    }
  });

  it("D: a delivered outcome has no stopCase even when the parent is undelivered", () => {
    const t = trail();
    t.open("M", "improvement");
    t.open("d", "outcome", "M");
    t.set("d", "closed", "closed");
    t.fact("cd", "case-closed", "d");
    t.set("M", "undelivered");
    expect(t.row("d")).toMatchObject({ stopCase: null, next: "delivered" });
  });

  it("E: a parent that is not undelivered, or no parent, gives no stopCase", () => {
    const t = trail();
    t.open("M", "improvement");
    t.open("e", "outcome", "M");
    t.set("e", "shaped", "cancelled");
    t.fact("cx", "case-cancelled", "e");
    t.open("lone", "outcome");
    t.set("lone", "shaped", "cancelled");
    t.fact("cy", "case-cancelled", "lone");
    expect(t.row("e")).toMatchObject({
      stopCase: null,
      next: "chief-of-staff: reconcile disposition",
    });
    expect(t.row("lone")?.stopCase).toBeNull();
  });

  it("F: a closed unsuccessful successor names the parent on the original root", () => {
    const t = trail();
    t.open("M", "improvement");
    t.open("a", "outcome", "M");
    t.set("a", "shaped", "cancelled");
    t.fact("cx", "case-cancelled", "a");
    t.open("s", "outcome", "M");
    t.set("s", "abandoned", "closed");
    t.fact("cs", "case-closed", "s");
    t.set("M", "undelivered", "closed");
    expect(t.row("a")).toMatchObject({ stopCase: "M", next: "final stop (undelivered)" });
  });

  it("G: the default columns stay and stopCase has the id column type", () => {
    expect(view.show).toEqual(["root", "objective", "next", "risk"]);
    expect(view.columns["stopCase"]).toBe("id");
  });
});
