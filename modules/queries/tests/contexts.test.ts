import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  objectives as objectivesView,
  deliveryContract,
  deliveryBudget,
  deliveryHoldsSql,
  deliveryReviews,
  gardenContext,
  closedInvestigationCosts,
  investigationCost,
  retroWindow,
  retroParticipations,
} from "../index.ts";
import { closedInvestigationCostsTests } from "./lib/closed-investigation-costs.ts";

type Fields = Readonly<Record<string, unknown>>;

// Match the tables Telar exposes to views. Timestamps intentionally tie so only
// the fact sequence can establish the retro boundary and the order of turns.
function trail() {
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
  const retro = (outcome = "all") => db.prepare(retroWindow.sql).all({ project: "alpha", outcome });
  const garden = () => db.prepare(gardenContext.sql).all({ project: "alpha", repo: "service" });
  const delivery = (id: string) => db.prepare(deliveryReviews.sql).all({ case: id });
  const verdict = (id: string, state: string) =>
    db.prepare("UPDATE cases SET state=? WHERE id=?").run(state, id);
  return {
    participants: () =>
      db
        .prepare(retroParticipations.sql)
        .all()
        .map((row) => {
          const checked = retroParticipations.row["~standard"].validate(row);
          if (!("value" in checked)) throw new Error(JSON.stringify(checked));
          return checked.value;
        }),
    fact,
    batch: (id: string, batch: string) =>
      db.prepare("UPDATE facts SET batch_id=? WHERE id=?").run(batch, id),
    open,
    close,
    retro,
    garden,
    delivery,
    verdict,
    cancel: (id: string, reason = "withdrawn") => {
      db.prepare("UPDATE cases SET phase='cancelled' WHERE id=?").run(id);
      fact(`cancel-${id}`, "case-cancelled", id, { reason });
    },
    now: (ms: number) => db.prepare("UPDATE clock SET now_ms=?").run(ms),
    holds: (now: number) => {
      db.prepare("UPDATE clock SET now_ms=?").run(now);
      return db.prepare(deliveryHoldsSql).all();
    },
    objectives: () => db.prepare(objectivesView({ outcome: { building: ["builder"] } }).sql).all(),
    contract: (id: string) => db.prepare(deliveryContract.sql).all({ case: id }),
    budget: (id: string) => db.prepare(deliveryBudget.sql).all({ case: id }),
    hide: (id: string) => db.prepare("DELETE FROM cases WHERE id=?").run(id),
    closedCosts: () => db.prepare(closedInvestigationCosts.sql).all(),
    investigation: (id: string) => db.prepare(investigationCost.sql).all({ case: id }),
    setTime: (id: string, ms: number) =>
      db.prepare("UPDATE facts SET at_ms=? WHERE id=?").run(ms, id),
  };
}

const service = { project: "alpha", repo: "service", title: "Repair startup" };
function setup(participation: string) {
  const t = trail();
  t.open("one", "outcome", service);
  t.open("child", "reading", {}, "one");
  t.fact("binding", "seat-bound", null, {
    seat_id: "s",
    role: "reviewer",
    binding: { kind: "case", case_id: "child" },
  });
  const work = (id: string, outcome = "done") =>
    t.fact(id, "work-recorded", null, {
      seat_id: "s",
      session: "private",
      outcome,
      started_at: "1970-01-01T00:00:00.900Z",
      ended_at: "1970-01-01T00:00:01.100Z",
    });
  work("old");
  t.open("area", "area", { improvementSchedules: [{ project: "alpha", participation }] });
  t.verdict("area", "open");
  return { ...t, work };
}
describe("participation retros", () => {
  it("uses the recorded turn, keeps the outcome open and consumes only the investigated work", () => {
    const t = setup("all");
    t.work("first");
    t.work("next", "limited");
    expect(t.participants()).toEqual([
      {
        case: "area",
        project: "alpha",
        role: "reviewer",
        seat: "s",
        outcome: "one",
        fact: "first",
        signal: "idle",
        answer: {
          _tag: "OpenParticipationRetro",
          project: "alpha",
          targetOutcome: "one",
          targetWork: "first",
        },
      },
    ]);
    t.open("inspection", "retro", { project: "alpha", targetOutcome: "one", targetWork: "first" });
    expect(t.participants()).toEqual([]);
    t.close("inspection");
    expect(t.participants()).toMatchObject([{ fact: "next", signal: "limited" }]);
  });
  it("skips ordinary work and detects a reopen within the same outcome", () => {
    const t = setup("friction");
    t.fact("ready", "answer-recorded", "child", { seat_id: "s", payload: { _tag: "Ready" } });
    t.work("ordinary");
    expect(t.participants()).toEqual([]);
    t.fact("reject", "answer-recorded", "child", { seat_id: "s", payload: { _tag: "Reopen" } });
    t.work("reopened");
    expect(t.participants()).toMatchObject([{ fact: "reopened", signal: "reopen" }]);
  });
  it("does not investigate a disabled project", () => {
    const t = setup("off");
    t.work("bad", "failed");
    expect(t.participants()).toEqual([]);
  });
  it("keeps a shared turn distinct by outcome and skips cost supplements", () => {
    const t = setup("all");
    t.open("two", "outcome", service);
    t.fact("lead", "seat-bound", null, { seat_id: "l", role: "lead", binding: { kind: "all" } });
    const served = { seat_id: "l", cases: ["one", "child", "two"], outcome: "done" };
    t.fact("cost", "work-recorded", null, { ...served, work_id: "paid:cost:final" });
    t.fact("live", "work-recorded", null, { ...served, work_id: "paid" });
    expect(t.participants()).toMatchObject([{ fact: "live", outcome: "one", role: "lead" }]);
    t.open("first", "retro", { project: "alpha", targetOutcome: "one", targetWork: "live" });
    t.close("first");
    expect(t.participants()).toMatchObject([{ fact: "live", outcome: "two" }]);
  });
});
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
  it("keeps only the final close request from a closed escalation in this outcome and project", () => {
    const t = trail();
    t.open("one", "outcome", service);
    t.open("two", "outcome", service);
    for (const id of ["done", "other", "foreign", "open", "cancelled"]) {
      const project = id === "foreign" ? "beta" : "alpha";
      t.open(id, "escalation", { project }, id === "other" ? "two" : "one");
      for (const reason of ["superseded", "stop"])
        t.fact(id + "-" + reason, "answer-recorded", id, {
          payload: { _tag: "CloseRequest", reason },
        });
      if (id === "cancelled") t.cancel(id);
      else if (id !== "open") t.close(id);
    }
    t.cancel("one");
    t.setTime("done-stop", 1010);
    t.setTime("cancel-one", 1030);
    const row = retroWindow.row["~standard"].validate(t.retro("one")[0]);
    expect(row).toMatchObject({
      value: {
        escalationClosures: [
          { case: "done", fact: "done-stop", reason: "stop", untilCancellationMs: 20 },
        ],
      },
    });
  });
  it("orders verdicts by answer, even without findings or distinct timestamps", () => {
    const t = trail();
    t.open("one", "outcome", service);
    t.open("two", "outcome", service);
    t.open("interrupted", "reading", { round: "first", reader: "reviewer" }, "one");
    t.fact("unfinished", "answer-recorded", "interrupted", { payload: { _tag: "Ready" } });
    for (const [id, parent, round, tag] of [
      ["z", "one", "first", "Reopen"],
      ["other", "two", "other", "Ready"],
      ["a", "one", "next", "Ready"],
    ] as const) {
      t.open(id, "reading", { round, reader: "reviewer" }, parent);
      if (id === "z") t.fact("earlier", "answer-recorded", id, { payload: { _tag: "Reopen" } });
      t.fact("answer-" + id, "answer-recorded", id, { payload: { _tag: tag } });
      t.verdict(id, tag.toLowerCase());
    }
    t.close("one");
    const row = retroWindow.row["~standard"].validate(t.retro("one")[0]);
    expect(row).toMatchObject({
      value: {
        openedSeq: 1,
        verdicts: [
          { case: "z", reader: "reviewer", round: "first", fact: "answer-z", verdict: "Reopen" },
          { case: "a", reader: "reviewer", round: "next", fact: "answer-a", verdict: "Ready" },
        ],
      },
    });
  });

  it("only attributes a unique verified integration to the matching submitted head", () => {
    const t = trail();
    const head = "a".repeat(40);
    const commit = "b".repeat(40);
    const ref = { kind: "commit", id: commit };
    const check = {
      check: "github.merged",
      args: { head, repo: service.repo },
      ok: true,
      evidence: { refs: [{ kind: "pull-request", id: "14" }, ref] },
    };
    t.open("one", "outcome", { ...service, head });
    t.fact("failed", "check-observed", "one", { ...check, ok: false });
    t.fact("other", "check-observed", "one", { ...check, args: { head, repo: "other" } });
    t.fact("old", "check-observed", "one", { ...check, args: { ...check.args, head: commit } });
    t.fact("ambiguous", "check-observed", "one", { ...check, evidence: { refs: [ref, ref] } });
    t.close("one");
    expect(t.retro("one")[0]?.["merged"]).toBeNull();
    t.open("two", "outcome", { ...service, head });
    t.fact("f-000077", "check-observed", "two", check);
    t.close("two");
    expect(t.retro("two")[0]?.["merged"]).toEqual(JSON.stringify({ commit, fact: "f-000077" }));
  });
  it("explains a targeted withdrawal without counting it in the full window", () => {
    const t = trail();
    t.open("parent", "improvement", service);
    t.open("withdrawn", "outcome", service, "parent");
    t.fact("held", "case-wait-recorded", "withdrawn", {
      by_role: "lead",
      targets: [{ kind: "case", case_id: "parent" }],
      reason: "private details",
    });
    t.fact("stop", "case-withdrawn", "withdrawn", { by_role: "chief-of-staff" });
    t.cancel("withdrawn", "Below the agreed threshold");
    for (const id of ["stop", "cancel-withdrawn"]) t.batch(id, "batch");
    t.setTime("cancel-withdrawn", 1050);
    t.setTime("held", 1037);
    expect(t.retro()).toEqual([]);
    expect(t.retro("withdrawn")).toHaveLength(1);
    const row = retroWindow.row["~standard"].validate(t.retro("withdrawn")[0]);
    expect(row).toMatchObject({
      value: {
        state: "active",
        elapsedMs: 50,
        cancellation: {
          fact: "cancel-withdrawn",
          reason: "Below the agreed threshold",
          withdrawal: { fact: "stop", role: "chief-of-staff" },
          pendingWait: { fact: "held", role: "lead", onParent: 1, untilCancellationMs: 13 },
        },
      },
    });
    expect(JSON.stringify(row)).not.toContain("private details");
    t.setTime("held", 1051);
    expect(retroWindow.row["~standard"].validate(t.retro("withdrawn")[0])).toMatchObject({
      value: { cancellation: { pendingWait: { untilCancellationMs: null } } },
    });
    t.open("nested", "outcome", service, "parent");
    t.fact("held-again", "case-wait-recorded", "nested", {
      by_role: "lead",
      targets: [{ kind: "case", case_id: "parent" }],
    });
    t.fact("clear", "case-wait-cleared", "nested", {});
    t.cancel("nested");
    t.batch("cancel-nested", "batch");
    expect(retroWindow.row["~standard"].validate(t.retro("nested")[0])).toMatchObject({
      value: { cancellation: { withdrawal: null, pendingWait: null } },
    });
  });

  it("reuses a participation report without advancing the project cursor", () => {
    const t = trail();
    t.open("task", "outcome", service);
    t.close("task");
    const report = {
      basis: "records",
      environment: "Fast checks",
      assignment: "Clear",
      project: "No docs",
      evidence: [{ kind: "fact", id: "w", title: "Work" }],
    };
    t.open("r", "retro", {
      project: "alpha",
      targetOutcome: "task",
      targetWork: "w",
      summary: "Inspect project setup",
      conclusion: "The second review already checked setup",
    });
    t.fact("finding", "answer-recorded", "r", { payload: { _tag: "Clean", report } });
    t.close("r");
    expect(t.retro().map((r) => r["case"])).toEqual(["r", "task"]);
    expect(retroWindow.row["~standard"].validate(t.retro("task")[1])).toMatchObject({
      value: {
        report,
        targetOutcome: "task",
        targetWork: "w",
        summary: "Inspect project setup",
        conclusion: "The second review already checked setup",
      },
    });
  });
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

  it("shares legacy activity once per case within the seat's inclusive time window", () => {
    const { open, fact, setTime, budget, close, retro } = trail();
    for (const id of ["one", "two", "other"]) open(id, "outcome", service);
    fact("answered", "answer-recorded", "one", { seat_id: "shared" });
    fact("read", "message-read", "one", { seat_id: "shared" });
    fact("sent", "message-recorded", "two", { origin: { from_seat: "shared" } });
    fact("late", "case-wait-recorded", "other", { by_seat: "shared" });
    fact("early", "message-acked", "other", { seat_id: "shared" });
    fact("foreign", "case-withdrawn", "other", { by_seat: "different" });
    setTime("early", 999);
    setTime("sent", 62000);
    setTime("late", 62001);
    fact("legacy", "work-recorded", null, {
      seat_id: "shared",
      started_at: "1970-01-01T00:00:01.000Z",
      ended_at: "1970-01-01T00:00:02.000Z",
      evidence: { readingsScope: "turn", readings: { usd: 6 } },
    });
    for (const id of ["one", "two", "other"]) close(id);
    expect(budget("one")).toMatchObject([{ knownUsd: 3, turns: 1 }]);
    expect(budget("two")).toMatchObject([{ knownUsd: 3, turns: 1 }]);
    expect(budget("other")).toMatchObject([{ knownUsd: null, turns: 0 }]);
    expect(retro("two")).toMatchObject([{ usd: 3 }]);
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
  open("retry", "outcome", { ...service, extraReopenUsed: "f-000005", interruptedRound: "first" });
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
  const unknown = { extraReopenUsed: "unknown", interruptedRound: "unknown" };
  const expected = { part: "item", attempts: 2, rounds: 3, rejected: 2, interrupted: 2 };
  expect(delivery("item")).toEqual([{ ...expected, ...unknown }]);
  expect(delivery("retry")).toEqual([
    { ...expected, extraReopenUsed: "f-000005", interruptedRound: "first" },
  ]);
  expect(delivery("sibling")).toEqual([
    { ...unknown, part: "sibling", attempts: 2, rounds: 1, rejected: 1, interrupted: 1 },
  ]);
  expect(delivery("split")).toEqual([
    { ...unknown, part: "split", attempts: 1, rounds: 0, rejected: 0, interrupted: 0 },
  ]);
  expect(delivery("fresh")).toEqual([]);
  expect(delivery("missing")).toEqual([]);
});

it("retains the original acceptance and first approved design across replacements and redesign", () => {
  const { open, fact, contract } = trail();
  open("root", "outcome", {
    ...service,
    doneWhen: "Send once",
    approvalTerms: "Measure first. One correction.",
    partReplacements: [{ part: "part", by: "next" }],
  });
  open("part", "outcome", { ...service, doneWhen: "One receipt" }, "root");
  fact("declared", "case-data-recorded", "part", { field: "invariants", value: ["One token"] });
  fact("original", "step-taken", "part", { step: "go" });
  fact("after", "case-data-recorded", "part", { field: "invariants", value: ["Two tokens"] });
  fact("later", "step-taken", "part", { step: "go" });
  open("next", "outcome", { ...service, doneWhen: "Keep the receipt" });
  open("read", "reading", {}, "next");
  expect(contract("read")).toMatchObject([
    { acceptance: "Send once", approvalTerms: "Measure first. One correction." },
    { orderFact: "open-part", approvalFact: "original", constraints: '["One token"]' },
    { acceptance: "Keep the receipt", approvalTerms: null },
  ]);
});
it("reserves the opening turn without assigning its area share to the investigation", () => {
  const { open, fact, batch, investigation } = trail();
  open("area", "area", {});
  fact("answer", "answer-recorded", "area", { role: "chief-of-staff", seat_id: "chief" });
  open("run", "garden", service, "area");
  fact("second", "answer-recorded", "area", { role: "chief-of-staff", seat_id: "peer" });
  open("other", "retro", service, "area");
  batch("answer", "b1");
  batch("open-run", "b1");
  batch("second", "b2");
  batch("open-other", "b2");
  const work = (id: string, seat: string, cases: string[], usd: number, start = 0) =>
    fact(id, "work-recorded", null, {
      seat_id: seat,
      cases,
      started_at: new Date(start).toISOString(),
      ended_at: new Date(2000).toISOString(),
      evidence: { readingsScope: "turn", readings: { usd } },
    });
  fact("leader", "seat-bound", null, { seat_id: "chief", role: "chief-of-staff" });
  fact("worker", "seat-bound", null, { seat_id: "reader", role: "gardener" });
  work("late", "chief", ["area"], 50, 1001);
  work("different", "peer", ["area", "other"], 60);
  work("opening", "chief", ["area"], 2);
  expect(investigation("run")).toMatchObject([
    { turns: 1, sharedTurns: 1, linkedUsd: null, wholeTurnsUsd: 2, chiefUsd: 2 },
  ]);
  expect(investigation("other")).toMatchObject([
    { turns: 1, sharedTurns: 1, linkedUsd: 30, wholeTurnsUsd: 60, otherUsd: null },
  ]);
  work("analyst", "reader", ["run"], 1);
  expect(investigation("run")).toMatchObject([
    { turns: 2, sharedTurns: 1, linkedUsd: 1, wholeTurnsUsd: 3 },
  ]);
  expect(investigation("run")).toMatchObject([{ investigatorUsd: 1, chiefUsd: 2, otherUsd: null }]);
  work("ambiguous", "chief", ["area"], 4);
  expect(investigation("run")).toMatchObject([
    { turns: 1, linkedUsd: 1, wholeTurnsUsd: 1, chiefUsd: null },
  ]);
});
it("separates investigation shares from the price of whole turns without billing the area twice", () => {
  const { open, fact, investigation, cancel } = trail();
  open("area", "area", {});
  open("run", "garden", service, "area");
  open("brief", "conversation", { improvementRun: "run" }, "area");
  open("check", "clarity", {}, "brief");
  open("change", "improvement", { run: "run" }, "area");
  open("first", "outcome", service, "change");
  cancel("first");
  open(
    "second",
    "outcome",
    { ...service, partReplacements: [{ part: "part", by: "new" }] },
    "change",
  );
  open("part", "outcome", service, "second");
  open("new", "outcome", service, "area");
  open("review", "reading", {}, "new");
  open("other", "retro", service, "area");
  const charge = (id: string, cases: string[], usd?: number) =>
    fact(id, "work-recorded", null, {
      seat_id: "pool",
      cases,
      evidence: { readingsScope: "turn", readings: { usd } },
    });
  const bind = (id: string, role: string) =>
    fact(id, "seat-bound", null, { seat_id: "pool", role });
  bind("coord", "chief-of-staff");
  charge("shared", ["area", "run", "brief", "first"], 4);
  bind("build", "builder");
  charge("approve", ["check"], 1);
  charge("correct", ["second", "review"], 2);
  charge("another", ["area"], 100);
  bind("research", "gardener");
  charge("unpriced", ["other", "change"]);
  expect(investigation("run")).toEqual([
    {
      run: "run",
      turns: 4,
      unknownTurns: 1,
      sharedTurns: 2,
      linkedUsd: 6,
      wholeTurnsUsd: 7,
      investigatorUsd: null,
      chiefUsd: 4,
      otherUsd: 3,
    },
  ]);
  expect(investigation("other")).toMatchObject([
    { turns: 1, unknownTurns: 1, linkedUsd: null, wholeTurnsUsd: null },
  ]);
  expect(investigation("area")).toEqual([]);
});

it("keeps a known analyst charge in the subtotal without pricing the interview", () => {
  const { open, fact, investigation } = trail();
  open("retro", "retro", service);
  const record = (id: string, readings: Record<string, number>) =>
    fact(id, "work-recorded", null, {
      seat_id: "analyst",
      cases: ["retro"],
      evidence: { readingsScope: "turn", readings },
    });
  fact("assigned", "seat-bound", null, { seat_id: "analyst", role: "retro" });
  record("free", { usd: 0 });
  expect(investigation("retro")).toMatchObject([{ investigatorUsd: 0 }]);
  record("complete", { usd: 1, "analyst.usd": 0.5 });
  expect(investigation("retro")).toMatchObject([{ investigatorUsd: 1 }]);
  record("interview", { "analyst.usd": 0.25 });
  expect(investigation("retro")).toMatchObject([{ investigatorUsd: null }]);
  record("unpriced", {});
  expect(investigation("retro")).toMatchObject([
    { turns: 4, unknownTurns: 2, linkedUsd: 1.25, wholeTurnsUsd: 1.25, investigatorUsd: null },
  ]);
});

describe("delivery budget", () => {
  const rule = {
    mode: "observe",
    orderKind: "OrderPart",
    maxCostUsd: 5,
    maxElapsedMinutes: 1,
    maxReopenRounds: 2,
  };
  it("keeps the original allowance and follows the replacement through closure", () => {
    const { open, cancel, fact, budget, holds, objectives, close, setTime } = trail();
    open("proposal", "improvement", service);
    open(
      "first",
      "outcome",
      { ...service, deliveryBudgets: [{ ...rule, orderKind: "Order", mode: "enforce" }] },
      "proposal",
    );
    fact("paid", "work-recorded", null, {
      seat_id: "pool",
      cases: ["first"],
      evidence: { readingsScope: "turn", readings: { usd: 3 } },
    });
    fact("fix", "step-taken", "first", { step: "reopen" });
    cancel("first");
    open("next", "outcome", service, "proposal");
    fact("cap", "answer-recorded", "next", {
      shape: "outcome-lead-answer",
      payload: { _tag: "Go", budget: { maxCostUsd: 4 } },
    });
    expect(holds(61000)).toMatchObject([
      { caseId: "next", reason: "Delivery first reached its time limit. User decision required." },
    ]);
    expect(budget("next")).toMatchObject([
      { root: "first", knownUsd: 3, maxCostUsd: 4, reopens: 1 },
    ]);
    expect(objectives()).toMatchObject([
      { root: "first", attempts: 2, next: "next active (unknown)" },
    ]);
    close("next");
    setTime("close-next", 2600);
    expect(objectives()).toMatchObject([
      { root: "first", state: "closed", next: "delivered", elapsedMs: 1600 },
    ]);
  });
  it("stops both clocks at withdrawal and separates a settled final stop from an unresolved one", () => {
    const { open, cancel, budget, objectives, setTime, now, verdict } = trail();
    open("proposal", "improvement", service);
    open("first", "outcome", { ...service, deliveryBudgets: [rule] }, "proposal");
    cancel("first");
    setTime("cancel-first", 2600);
    for (const at of [3000, 9000]) {
      now(at);
      expect(budget("first")).toMatchObject([{ elapsedMs: 1600 }]);
      expect(objectives()).toMatchObject([
        { next: "chief-of-staff: reconcile disposition", elapsedMs: 1600, risk: "stopped attempt" },
      ]);
    }
    verdict("proposal", "undelivered");
    expect(objectives()).toMatchObject([
      { next: "final stop (undelivered)", elapsedMs: 1600, risk: "stopped attempt" },
    ]);
  });
  it.each(["abandoned", "escalation-closed"])(
    "uses the improvement's final decision for a delivery ending in %s",
    (state) => {
      const { open, close, verdict, objectives } = trail();
      open("proposal", "improvement", service);
      open("first", "outcome", service, "proposal");
      close("first");
      verdict("first", state);
      expect(objectives()).toMatchObject([{ next: "chief-of-staff: reconcile disposition" }]);
      close("proposal");
      verdict("proposal", "undelivered");
      expect(objectives()).toMatchObject([
        { state, next: "final stop (undelivered)", risk: "stopped attempt" },
      ]);
    },
  );
  it("keeps an active attempt on the live clock", () => {
    const { open, budget, objectives, now } = trail();
    open("order", "outcome", { ...service, deliveryBudgets: [rule] });
    for (const at of [3000, 9000]) {
      now(at);
      expect(budget("order")).toMatchObject([{ elapsedMs: at - 1000 }]);
      expect(objectives()).toMatchObject([{ elapsedMs: at - 1000 }]);
    }
  });
  it("uses the live clock, with a precise next check and no cross-project holds", () => {
    const { open, fact, holds, close, budget } = trail();
    open("root", "outcome", {
      ...service,
      specRef: "example/app#5",
      deliveryBudgets: [{ ...rule, mode: "enforce" }],
    });
    open("part", "outcome", service, "root");
    open("other", "outcome", { ...service, specRef: "example/app#5", deliveryBudgets: [rule] });
    open("ex", "escalation", {}, "part");
    expect(holds(60999)).toHaveLength(2);
    expect(holds(60999)).toContainEqual({ caseId: "part", reason: null, recheckAtMs: 61000 });
    expect(holds(61000)).toContainEqual({
      caseId: "part",
      reason: "Delivery root reached its time limit. User decision required.",
      recheckAtMs: null,
    });
    expect(budget("part")).toMatchObject([{ elapsedMs: 60000, limitReason: "time" }]);
    close("part");
    fact("turn", "work-recorded", null, {
      seat_id: "pool",
      cases: ["part"],
      evidence: { readingsScope: "turn", readings: { usd: 5 } },
    });
    expect(holds(2000)).toEqual([
      {
        caseId: "root",
        reason: "Delivery root reached its cost limit. User decision required.",
        recheckAtMs: null,
      },
    ]);
  });
  it("shows a lead budget without a project rule and never turns it into a hold", () => {
    const { open, fact, budget, objectives, holds } = trail();
    open("root", "outcome", service);
    expect(budget("root")).toMatchObject([
      { maxCostUsd: null, maxElapsedMinutes: null, maxReopenRounds: null },
    ]);
    const limits = { maxCostUsd: 0, maxElapsedMinutes: 2, maxReopenRounds: 1 };
    fact("go", "answer-recorded", "root", {
      shape: "outcome-lead-answer",
      payload: { _tag: "Go", budget: limits },
    });
    expect(holds(122000)).toEqual([]);
    expect(budget("root")).toMatchObject([
      { ...limits, mode: "unconfigured", limitReason: "time" },
    ]);
    expect(objectives()).toMatchObject([{ ...limits, risk: "time" }]);
  });
  it("reserves increases to the user and preserves the cap through another Go", () => {
    const { open, fact, budget } = trail();
    open("root", "outcome", {
      ...service,
      specRef: "example/app#5",
      deliveryBudgets: [{ ...rule, maxElapsedMinutes: 60 }],
      deliveryExtensions: [{ minutes: 3, usd: 1, rounds: 0, reason: "finish" }],
    });
    for (const n of [1, 2])
      fact("go-" + n, "answer-recorded", "root", {
        shape: "outcome-lead-answer",
        payload: {
          _tag: "Go",
          budget: { maxCostUsd: n * 9, maxElapsedMinutes: n * 20, maxReopenRounds: n },
        },
      });
    expect(budget("root")).toMatchObject([
      { maxCostUsd: 6, maxElapsedMinutes: 23, maxReopenRounds: 1 },
    ]);
  });
  it("keeps exhausted replacements waiting while unrelated parts can still work", () => {
    const { open, fact, holds } = trail();
    open("root", "outcome", {
      ...service,
      specRef: "example/app#5",
      deliveryBudgets: [{ ...rule, mode: "enforce", maxReopenRounds: 1 }],
      partReplacements: [{ part: "part", by: "next" }],
    });
    open("part", "outcome", service, "root");
    open("next", "outcome", service);
    open("other", "outcome", service, "root");
    fact("retry", "step-taken", "part", { step: "reopen", from: "reading", to: "reopening" });
    expect(holds(1500).filter((r) => r["reason"] !== null)).toEqual([
      {
        caseId: "next",
        reason: "Delivery root reached its review limit. User decision required.",
        recheckAtMs: null,
      },
    ]);
  });
  it("shares cost across children and replacements, splitting a shared turn once", () => {
    const { open, fact, budget } = trail();
    const link = { part: "part", by: "next" };
    open("root", "outcome", {
      ...service,
      specRef: "example/app#5",
      deliveryBudgets: [rule],
      partReplacements: [link, link],
    });
    open("part", "outcome", service, "root");
    open("next", "outcome", service);
    open("read", "reading", {}, "next");
    open("other", "outcome", service);
    fact("turn", "work-recorded", null, {
      seat_id: "pool",
      cases: ["read", "part", "other"],
      evidence: { readingsScope: "turn", readings: { usd: 9 } },
    });
    fact("unknown", "work-recorded", null, {
      seat_id: "pool",
      cases: ["part"],
      evidence: { readings: { usd: 300 } },
    });
    fact("retry", "step-taken", "part", { step: "reopen", from: "reading", to: "reopening" });
    fact("redesign", "step-taken", "next", {
      step: "redesign-from-reading",
      from: "reading",
      to: "designing",
    });
    expect(budget("read")).toMatchObject([
      {
        root: "root",
        mode: "observe",
        knownUsd: 6,
        unknownTurns: 1,
        turns: 2,
        reopens: 2,
        limitReason: "cost",
      },
    ]);
    expect(budget("part")).toEqual(budget("next"));
    expect(budget("other")).toMatchObject([{ mode: "unconfigured", knownUsd: 3, unknownTurns: 0 }]);
    expect(budget("all")).toHaveLength(2);
  });
  it("counts parallel waits once, ignores time after closing and never invents spend", () => {
    const { open, fact, close, setTime, budget } = trail();
    open("root", "outcome", { ...service, specRef: "example/app#3", deliveryBudgets: [rule] });
    open("a", "escalation", {}, "root");
    open("b", "escalation", {}, "root");
    const step = (id: string, target: string, from: string, to: string, at: number) => {
      fact(id, "step-taken", target, { step: id, from, to });
      setTime(id, at);
    };
    step("start", "root", "ordered", "designing", 10000);
    step("ask1", "a", "talking", "waiting-on-you", 20000);
    step("ask2", "b", "talking", "waiting-on-you", 30000);
    step("end1", "a", "waiting-on-you", "talking", 40000);
    step("end2", "b", "waiting-on-you", "talking", 50000);
    close("root");
    setTime("close-root", 100000);
    open("later", "outcome", service);
    setTime("open-later", 200000);
    expect(budget("root")).toMatchObject([
      { elapsedMs: 60000, limitReason: "time", knownUsd: null, turns: 0 },
    ]);
    expect(budget("missing")).toEqual([]);
  });
});

it("reports one objective through a failed part, replacement, interrupted reading and closure", () => {
  const { open, verdict, close, objectives } = trail();
  open("root", "outcome", {
    ...service,
    doneWhen: "Send once",
    partReplacements: [{ part: "first", by: "retry" }],
  });
  open("first", "outcome", service, "root");
  close("first");
  verdict("first", "abandoned");
  open("retry", "outcome", service);
  verdict("retry", "building");
  open("review", "reading", { reader: "architect" }, "retry");
  close("review");
  verdict("review", "interrupted");
  expect(objectives()).toMatchObject([
    {
      root: "root",
      acceptance: "Send once",
      attempts: 3,
      interrupted: 1,
      next: "retry building (builder)",
      evidence: "close-review",
    },
  ]);
  close("retry");
  close("root");
  verdict("root", "abandoned");
  expect(objectives()).toMatchObject([
    { risk: "stopped attempt", next: "chief-of-staff: reconcile disposition" },
  ]);
  verdict("root", "closed");
  expect(objectives()).toMatchObject([{ next: "delivered", risk: "" }]);
});

it("names an external dependency without charging its work to the order or reviving a cleared wait", () => {
  const { open, verdict, fact, objectives } = trail();
  open("order", "outcome", service);
  verdict("order", "building");
  open("decision", "conversation", {});
  fact("blocked", "case-wait-recorded", "order", {
    targets: [
      { kind: "case", case_id: "decision" },
      { kind: "check", check: "ci", args: {} },
    ],
    reason: "Wait for scope approval",
  });
  expect(objectives()).toMatchObject([
    {
      next: "order building (builder) waiting on decision + ci",
      evidence: "blocked",
      attempts: 1,
    },
  ]);
  fact("clear", "case-wait-cleared", "order", { cause: "settled" });
  expect(objectives()).toMatchObject([{ next: "order building (builder)", evidence: "clear" }]);
});

closedInvestigationCostsTests(trail);
