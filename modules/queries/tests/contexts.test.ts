import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
import { deliveryReviews, gardenContext, retroWindow } from "../index.ts";

type Fields = Readonly<Record<string, unknown>>;

// Match the tables Telar exposes to views. Timestamps intentionally tie so only
// the fact sequence can establish the retro boundary and the order of turns.
function trail() {
  const db = new DatabaseSync(":memory:");
  onTestFinished(() => db.close());
  db.exec(`
    CREATE TABLE cases (id TEXT PRIMARY KEY, protocol TEXT, parent TEXT, state TEXT, phase TEXT, data TEXT);
    CREATE TABLE facts (
      seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at_ms INTEGER, kind TEXT, case_id TEXT,
      spec_version TEXT, payload TEXT, source TEXT, ref TEXT
    );
  `);
  const fact = (id: string, kind: string, caseId: string | null, payload: Fields) => {
    db.prepare("INSERT INTO facts VALUES (NULL, ?, 1000, ?, ?, 'spec', ?, NULL, NULL)").run(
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
  const retro = (outcome = "all") => db.prepare(retroWindow.sql).all({ project: "alpha", outcome });
  const garden = () => db.prepare(gardenContext.sql).all({ project: "alpha", repo: "service" });
  const delivery = (id: string) => db.prepare(deliveryReviews.sql).all({ case: id });
  const verdict = (id: string, state: string) =>
    db.prepare("UPDATE cases SET state=? WHERE id=?").run(state, id);
  return { fact, open, close, retro, garden, delivery, verdict };
}

const service = { project: "alpha", repo: "service", title: "Repair startup" };
const findings = [
  { key: "a", title: "Drop duplicate setup" },
  { key: "b", title: "Measure startup" },
];
const choices = [
  { disposition: "Accept", reason: "Reproduced locally" },
  { disposition: "Decline", reason: "Different inputs" },
];

const proposals = findings.map((item) => ({ ...item, fact: "proposal-" + item.key }));
const decisions = choices.map((item, index) => ({
  ...item,
  proposal: index === 0 ? "proposal-b" : "proposal-a",
}));
describe("retro-window", () => {
  it("uses the last completed project-wide snapshot and keeps closures during that retro", () => {
    const { open, close, retro } = trail();
    open("old", "outcome", service);
    close("old");
    open("during", "outcome", service);
    open("full", "retro", { project: "alpha", targetOutcome: "", proposals, decisions });
    close("during");
    close("full");
    open("focus", "retro", { project: "alpha", targetOutcome: "old" });
    close("focus");
    open("other", "retro", { project: "beta", targetOutcome: "" });
    close("other");
    open("pending", "retro", { project: "alpha", targetOutcome: "" });
    open("active", "outcome", service);
    open("hidden", "outcome", { ...service, project: "beta" });
    close("hidden");

    expect(retro().map((row) => row["case"])).toEqual(["focus", "full", "during"]);
    expect(retro("old").map((row) => row["case"])).toEqual(["old", "focus", "full"]);
    expect(retro("active").map((row) => row["case"])).toEqual(["active", "focus", "full"]);
    expect(retro("hidden").map((row) => row["case"])).toEqual(["focus", "full"]);
    expect(retroWindow.row["~standard"].validate(retro()[1])).toMatchObject({
      value: {
        decisions: [
          { ...findings[1], ...choices[0] },
          { ...findings[0], ...choices[1] },
        ],
      },
    });
  });

  it("preserves each seat turn across failover and keeps paths, transcripts and credentials out", () => {
    const { fact, open, close, retro } = trail();
    open("one", "outcome", service);
    open("ask", "consult", {}, "one");
    open("blocked", "escalation", {}, "ask");
    fact("binding", "seat-bound", null, {
      seat_id: "seat",
      role: "reviewer",
      binding: { kind: "case", case_id: "ask" },
    });
    fact("first", "work-recorded", null, {
      seat_id: "seat",
      profile: "guild/runtime/acp/1@primary",
      session: "s-1",
      outcome: "limited",
      evidence: { readingsScope: "turn", readings: { usd: 1 } },
    });
    fact("second", "work-recorded", null, {
      seat_id: "seat",
      profile: "guild/runtime/acp/1@backup",
      session: "s-2",
      outcome: "done",
      evidence: {
        readingsScope: "turn",
        readings: { usd: 2, "tokens.input": 12 },
        transcript: "private transcript",
        credential: "private key",
      },
    });
    fact("third", "work-recorded", null, {
      seat_id: "seat",
      profile: "/local/path",
      session: "/local/session",
      readings: { usd: 50 },
    });
    close("one");
    const rows = retro();
    expect(JSON.stringify(rows)).not.toMatch(/private|local/);
    expect(retroWindow.row["~standard"].validate(rows[0])).toMatchObject({
      value: {
        case: "one",
        consults: ["ask"],
        escalations: ["blocked"],
        usd: null,
        turns: [
          {
            fact: "first",
            seat: "seat",
            role: "reviewer",
            profile: "guild/runtime/acp/1@primary",
            session: "s-1",
            result: "limited",
            usd: 1,
          },
          {
            fact: "second",
            seat: "seat",
            profile: "guild/runtime/acp/1@backup",
            session: "s-2",
            result: "done",
            input: 12,
            usd: 2,
          },
          { fact: "third", profile: null, session: null, usd: null },
        ],
      },
    });
  });

  it("apportions a shared turn once per outcome without assigning unscoped work", () => {
    const { open, close, fact, retro } = trail();
    open("one", "outcome", service);
    open("read", "reading", { round: "a" }, "one");
    open("two", "outcome", { ...service, project: "beta" });
    fact("both", "work-recorded", null, {
      seat_id: "shared",
      cases: ["one", "read", "two"],
      evidence: { readingsScope: "turn", readings: { usd: 3 } },
    });
    fact("missing", "work-recorded", null, { seat_id: "shared", readings: { usd: 5 } });
    close("one");
    close("two");
    expect(retroWindow.row["~standard"].validate(retro()[0])).toMatchObject({
      value: { case: "one", usd: 2, turns: [{ fact: "both", usd: 2 }] },
    });
  });
});

describe("garden-context", () => {
  it("isolates reviews and prior triage by project and repository, including partial triage", () => {
    const { open, close, garden } = trail();
    open("run", "garden", { ...service, proposals, decisions: decisions.slice(0, 1) });
    open("other", "garden", { ...service, repo: "app", proposals, decisions });
    close("other");
    open("beta", "outcome", { ...service, project: "beta" });
    close("beta");
    open("app", "outcome", { ...service, repo: "app" });
    close("app");
    open("one", "outcome", service);
    open(
      "read",
      "reading",
      { round: "a", findings: [{ title: "Remove obsolete gate", detail: "private trace" }] },
      "one",
    );
    close("one");
    expect(garden().map((row) => row["case"])).toEqual(["one", "run"]);
    expect(gardenContext.row["~standard"].validate(garden()[0])).toMatchObject({
      value: { findings: [{ case: "read", title: "Remove obsolete gate" }], reviewRounds: 1 },
    });
    expect(gardenContext.row["~standard"].validate(garden()[1])).toMatchObject({
      value: { decisions: [{ ...findings[1], ...choices[0] }] },
    });
  });
});

it("counts each round once per linked attempt and keeps unrelated outcomes separate", () => {
  const { open, delivery, verdict } = trail();
  const link = { part: "item", by: "retry" };
  open("split", "outcome", {
    ...service,
    partReplacements: [
      link,
      link,
      { part: "sibling", by: "other" },
      { part: "item", by: "foreign" },
    ],
  });
  open("item", "outcome", service, "split");
  open("sibling", "outcome", service, "split");
  open("retry", "outcome", service);
  open("other", "outcome", service);
  open("foreign", "outcome", { ...service, project: "beta" });
  for (const id of ["item", "retry", "other", "foreign"]) {
    for (const reader of ["architect", "reviewer", "verifier"]) {
      open(id + reader, "reading", { round: "first", reader }, id);
      verdict(id + reader, reader === "verifier" ? "interrupted" : "reopen");
    }
  }
  open("fresh", "reading", { round: "second" }, "retry");
  verdict("fresh", "approved");
  const expected = [{ part: "item", attempts: 2, rounds: 3, rejected: 2, interrupted: 2 }];
  expect(delivery("item")).toEqual(expected);
  expect(delivery("retry")).toEqual(expected);
  expect(delivery("sibling")).toEqual([
    { part: "sibling", attempts: 2, rounds: 1, rejected: 1, interrupted: 1 },
  ]);
  expect(delivery("split")).toEqual([
    { part: "split", attempts: 1, rounds: 0, rejected: 0, interrupted: 0 },
  ]);
  expect(delivery("fresh")).toEqual([]);
  expect(delivery("missing")).toEqual([]);
});
