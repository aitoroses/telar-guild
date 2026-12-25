import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
import type { View, ViewArg } from "telar/spec";
import { improvements, improvementHistory } from "../index.ts";

const evidence = [{ kind: "fact", id: "review", title: "Repeated review round" }];
function finding(fact: string) {
  return {
    fact,
    key: "review-delay",
    title: "Shorten review",
    risk: "hygiene",
    evidence,
    target: "review",
    change: "Combine checks",
    doneWhen: "One round",
    subtraction: "Drop duplicate check",
    baseline: "three rounds",
    signal: "rounds",
    criterion: "one round",
  };
}
function decision(proposal: string, disposition: string) {
  return { proposal, disposition, fact: "decision-" + proposal, reason: "Reduces waiting" };
}
const assessment = {
  result: "Inconclusive",
  reason: "Only one observation",
  before: "three",
  after: "two",
  sampleSize: 1,
  evidence,
  fact: "reading",
};

function trail() {
  const db = new DatabaseSync(":memory:");
  onTestFinished(() => db.close());
  db.exec(`
    CREATE TABLE cases (id TEXT PRIMARY KEY, parent TEXT, protocol TEXT, state TEXT, data TEXT, phase TEXT);
    CREATE TABLE facts (id TEXT PRIMARY KEY, seq INTEGER, at_ms INTEGER, case_id TEXT, kind TEXT);
  `);
  const add = (
    id: string,
    parent: string | null,
    protocol: string,
    state: string,
    data: object,
    phase = "open",
  ) =>
    db
      .prepare("INSERT INTO cases VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, parent, protocol, state, JSON.stringify({ project: "alpha", ...data }), phase);
  const run = (
    id: string,
    state: string,
    proposals: readonly string[],
    decisions: readonly object[],
    project = "alpha",
    protocol: "garden" | "retro" = "garden",
  ) => {
    for (const fact of proposals)
      db.prepare(
        "INSERT INTO facts SELECT ?, count(*)+1, 1000, ?, 'answer-recorded' FROM facts",
      ).run(fact, id);
    add(id, "area", protocol, state, {
      project,
      mode: protocol === "garden" ? "weeds" : "retro",
      ...(protocol === "garden" ? { repo: "service" } : {}),
      proposals: proposals.map(finding),
      decisions,
    });
  };
  const rows = <R>(
    view: Pick<View<R, { readonly project: ViewArg<string> }>, "sql" | "row">,
  ): R[] =>
    db
      .prepare(view.sql)
      .all({ project: "alpha" })
      .map((row) => {
        const checked = view.row["~standard"].validate(row);
        if (!("value" in checked)) throw new Error(JSON.stringify(checked));
        return checked.value;
      });
  const record = (id: string, owner: string, kind: string) =>
    db
      .prepare("INSERT INTO facts SELECT ?, count(*)+1, 1000, ?, ? FROM facts")
      .run(id, owner, kind);
  const raw = (view: typeof improvements): Record<string, unknown>[] =>
    db.prepare(view.sql).all({ project: "alpha" });
  return { add, run, rows, record, raw };
}

const stopRow = (
  outcome: { state: string; data: object; phase?: string } | null,
  followState = "undelivered",
  follow: object = {},
) => {
  const { add, run, rows } = trail();
  run("run", "closed", ["a"], [decision("a", "Accept")]);
  add("follow", "area", "improvement", followState, {
    run: "run",
    proposal: "a",
    disposition: "accepted",
    ...follow,
  });
  if (outcome)
    add("out", "follow", "outcome", outcome.state, outcome.data, outcome.phase ?? "closed");
  const [first] = rows(improvementHistory);
  if (!first) throw new Error("no history row");
  return first;
};

describe("improvement views", () => {
  it("keeps one review visible after every proposal was declined without reviving the proposals", () => {
    const { add, run, rows } = trail();
    for (const kind of ["garden", "retro"] as const) {
      const ids = [kind + "-1", kind + "-2"];
      run(
        kind,
        "closed",
        ids,
        ids.map((id) => decision(id, "Decline")),
        "alpha",
        kind,
      );
      add(kind + "-review", "area", "conversation", "talking", { improvementRun: kind });
    }
    expect(rows(improvements)).toMatchObject([
      {
        case: "retro-review",
        ritual: "retro-review",
        run: "retro",
        state: "talking",
        action: "review",
        disposition: "declined",
      },
      { case: "garden-review", run: "garden", action: "review" },
    ]);
    const history = rows(improvementHistory);
    expect(history).toHaveLength(4);
    expect(history.every((row) => row.action === null && row.case === row.run)).toBe(true);
  });
  it("never routes a closed, cancelled, unrelated or undecided review to cleanup", () => {
    const { add, run, rows } = trail();
    for (const id of ["closed", "cancelled", "other", "asking", "partial", "mixed", "missing"]) {
      const answers = [decision(id, "Decline")];
      if (id === "mixed") answers.push(decision("mixed2", "Defer"));
      run(id, "closed", ["partial", "mixed"].includes(id) ? [id, id + "2"] : [id], answers);
      if (id === "missing") continue;
      add(
        id + "-review",
        id === "other" ? "unrelated" : "area",
        "conversation",
        id === "asking" ? "waiting-on-you" : "talking",
        { improvementRun: id },
        ["closed", "cancelled"].includes(id) ? id : "open",
      );
    }
    expect(rows(improvements)).toEqual([]);
  });
  it("routes a withdrawal to the chief and shows only the replacement once ordered", () => {
    const { add, run, rows } = trail();
    run("r", "closed", ["p"], [decision("p", "Accept")]);
    add("i", "area", "improvement", "delivering", { run: "r", proposal: "p" });
    add("old", "i", "outcome", "designing", {}, "cancelled");
    expect(rows(improvements)).toMatchObject([{ case: "i", action: "revisit", outcome: null }]);
    add("new", "i", "outcome", "designing", {});
    expect(rows(improvements)).toMatchObject([{ case: "new", action: "deliver", outcome: "new" }]);
    expect(rows(improvementHistory)).toHaveLength(1);
  });
  it("keeps a sample open without inventing a dependency and distinguishes unchanged results", () => {
    const { add, run, rows, record } = trail();
    run(
      "r",
      "closed",
      ["future", "same"],
      [decision("future", "Accept"), decision("same", "Accept")],
      "alpha",
      "retro",
    );
    add("pending", "area", "improvement", "observing", {
      run: "r",
      proposal: "future",
      observationReason: "Need more deliveries",
    });
    add("past", "area", "improvement", "closed", {
      run: "r",
      proposal: "same",
      assessments: [{ ...assessment, result: "Ineffective" }],
    });
    add("delivery", "pending", "outcome", "closed", {});
    record("early-open", "early", "case-opened");
    record("shipped", "delivery", "case-closed");
    const observations = ["early", "other", "later", "later"].map((id, i) => {
      if (i !== 3) {
        add(id, null, "outcome", "closed", id === "other" ? { project: "beta" } : {});
        if (i !== 0) record(id + "-opened", id, "case-opened");
        record(id + "-closed", id, "case-closed");
      }
      record("reading-" + i, "check", "answer-recorded");
      return {
        improvement: "pending",
        sample: id,
        observation: "Two rounds",
        evidence,
        fact: "reading-" + i,
      };
    });
    const conclusion = "The first reading reopened the work. Only the next one was ready.";
    add("check", "area", "retro", "closed", { observations, conclusion });
    expect(rows(improvements)).toMatchObject([
      {
        action: "wait",
        state: "observing",
        outcomeClosedSeq: 4,
        after: [],
        observationReason: "Need more deliveries",
        observations: [{ ...observations[3], retro: "check", conclusion }],
      },
    ]);
    expect(rows(improvementHistory)[0]).toMatchObject({ result: "Ineffective" });
  });
  it("points at the next triage answer and keeps drafts and other projects out", () => {
    const { add, run, rows } = trail();
    run("private", "triaging-1", ["hidden"], [], "beta");
    run("draft", "collecting-1", ["draft"], []);
    run("run", "triaging-2", ["low", "next", "last"], [decision("last", "Decline")]);
    add("ritual", "area", "conversation", "open", { improvementRun: "run" });
    expect(rows(improvements)).toMatchObject([
      { case: "run", ritual: "ritual", proposal: "next", action: "triage", evidence },
    ]);
    expect(rows(improvementHistory)).toMatchObject([
      {
        proposal: "last",
        disposition: "declined",
        decision: "decision-last",
        reason: "Reduces waiting",
      },
      { proposal: "next" },
      { proposal: "low" },
    ]);
  });

  it("keeps decisions on repeated keys separate and surfaces the latest reason after a revisit", () => {
    const { add, run, rows } = trail();
    run("older", "closed", ["original"], [decision("original", "Decline")]);
    run("newer", "closed", ["repeat"], [decision("repeat", "Defer")], "alpha", "retro");
    add("revisited", "area", "improvement", "declined", {
      run: "newer",
      proposal: "repeat",
      disposition: "declined",
      reason: "The blocker was removed",
    });
    expect(rows(improvements)).toEqual([]);
    expect(rows(improvementHistory)).toMatchObject([
      {
        proposal: "repeat",
        mode: "retro",
        repo: null,
        disposition: "declined",
        reason: "The blocker was removed",
      },
      {
        proposal: "original",
        mode: "weeds",
        repo: "service",
        disposition: "declined",
        reason: "Reduces waiting",
      },
    ]);
  });

  it("prioritizes due decisions and measurements ahead of delivery and waiting", () => {
    const { add, run, rows } = trail();
    run(
      "run",
      "closed",
      ["a", "b", "c", "d", "e"],
      [
        decision("e", "Defer"),
        decision("d", "Accept"),
        decision("c", "Accept"),
        decision("b", "Accept"),
        decision("a", "Defer"),
      ],
    );
    add("due", "area", "improvement", "due", {
      run: "run",
      proposal: "a",
      disposition: "deferred",
    });
    add("measure", "area", "improvement", "measuring", {
      run: "run",
      proposal: "b",
      disposition: "accepted",
    });
    add("sample", "area", "improvement", "sampling", {
      run: "run",
      proposal: "c",
      disposition: "accepted",
      assessments: [assessment],
      after: ["another"],
    });
    add("delivery", "area", "improvement", "delivering", {
      run: "run",
      proposal: "d",
      disposition: "accepted",
    });
    add("wait", "area", "improvement", "deferred", {
      run: "run",
      proposal: "e",
      disposition: "deferred",
      after: ["dependency"],
    });
    add("other", "delivery", "outcome", "ordered", { project: "beta" });
    add("order", "delivery", "outcome", "designing", {});
    expect(rows(improvements)).toMatchObject([
      { action: "revisit", case: "due", proposal: "a" },
      { action: "evaluate", case: "measure" },
      {
        action: "deliver",
        case: "order",
        outcome: "order",
        outcomeState: "designing",
        improvement: "delivery",
      },
      { action: "wait", case: "wait", after: ["dependency"] },
      { action: "wait", case: "sample", assessments: [assessment], after: ["another"] },
    ]);
  });

  it("retains the evidence trail after delivery and distinguishes failed delivery from a measured change", () => {
    const { add, run, rows } = trail();
    run("run", "closed", ["a", "b"], [decision("b", "Accept"), decision("a", "Defer")]);
    const measured = {
      ...assessment,
      result: "Effective",
      sampleSize: 12,
      after: "one",
      reason: "Target met",
      fact: "test",
    };
    add("follow", "area", "improvement", "closed", {
      run: "run",
      proposal: "a",
      disposition: "accepted",
      assessments: [assessment, measured],
    });
    add("shipped", "follow", "outcome", "closed", {});
    add("failed", "area", "improvement", "undelivered", {
      run: "run",
      proposal: "b",
      disposition: "accepted",
    });
    add("aborted", "failed", "outcome", "abandoned", {});
    expect(rows(improvements)).toEqual([]);
    expect(rows(improvementHistory)).toMatchObject([
      { proposal: "b", state: "undelivered", outcomeState: "abandoned", result: null },
      {
        proposal: "a",
        state: "closed",
        disposition: "accepted",
        outcome: "shipped",
        result: "Effective",
        assessments: [assessment, measured],
      },
    ]);
  });
});

const measuredStop = "Smaller maximum, but test 37 to 41 s and check 39 to 42 s.";

it.each(["abandoned", "escalation-closed"])(
  "improvement views stop-reason: %s outcome gives its recorded stop beside the authorization",
  (state) => {
    expect(stopRow({ state, data: { abandonedReason: measuredStop } })).toMatchObject({
      decision: "decision-a",
      reason: "Reduces waiting",
      state: "undelivered",
      stopReason: measuredStop,
    });
  },
);
it.each([
  [{}],
  [{ abandonedReason: "  " }],
  [{ abandonedReason: "\t\n" }],
  [{ abandonedReason: 7 }],
])("improvement views stop-reason: a blank or missing reason gives null", (data) => {
  expect(stopRow({ state: "abandoned", data }).stopReason).toBeNull();
});
it("improvement views stop-reason: a withdrawal keeps reason as stored and takes no stop from the cancelled outcome", () => {
  const row = stopRow(
    { state: "abandoned", data: { abandonedReason: measuredStop }, phase: "cancelled" },
    "undelivered",
    { reason: "Withdrawn: feasibility limit" },
  );
  expect(row).toMatchObject({ reason: "Withdrawn: feasibility limit", outcome: null });
  expect(row.stopReason).toBeNull();
});
it("improvement views stop-reason: an outcome still open gives null", () => {
  const data = { abandonedReason: measuredStop };
  expect(stopRow({ state: "abandoned", data, phase: "open" }).stopReason).toBeNull();
});
it("improvement views stop-reason: an outcome of another project gives null", () => {
  const row = stopRow({
    state: "abandoned",
    data: { project: "beta", abandonedReason: measuredStop },
  });
  expect(row.stopReason).toBeNull();
});

it.each([
  ["delivered", "closed", { state: "closed", data: { abandonedReason: measuredStop } }],
  ["active", "delivering", { state: "building", data: { abandonedReason: measuredStop } }],
  ["declined", "declined", null],
  ["withdrawn without outcome", "undelivered", null],
  [
    "undelivered with closed outcome",
    "undelivered",
    { state: "closed", data: { abandonedReason: measuredStop } },
  ],
] as const)(
  "improvement views stop-reason-control: %s row has no stop",
  (_name, followState, outcome) => {
    expect(stopRow(outcome, followState).stopReason).toBeNull();
  },
);
it("improvement views stop-reason-control: a stop on one attempt of a repeated key never appears on another", () => {
  const { add, run, rows } = trail();
  run("run1", "closed", ["a"], [decision("a", "Accept")]);
  run("run2", "closed", ["b"], [decision("b", "Accept")]);
  add("f1", "area", "improvement", "undelivered", { run: "run1", proposal: "a" });
  add("o1", "f1", "outcome", "abandoned", { abandonedReason: measuredStop }, "closed");
  add("f2", "area", "improvement", "closed", { run: "run2", proposal: "b" });
  add("o2", "f2", "outcome", "closed", {});
  expect(rows(improvementHistory).map((r) => [r.proposal, r.stopReason])).toEqual([
    ["b", null],
    ["a", measuredStop],
  ]);
});
it("improvement views stop-reason-control: the work queue keeps its columns and never carries a stop", () => {
  const { add, run, raw } = trail();
  run("run", "closed", ["a"], [decision("a", "Accept")]);
  add("follow", "area", "improvement", "delivering", { run: "run", proposal: "a" });
  add("out", "follow", "outcome", "designing", { abandonedReason: measuredStop });
  const [queued] = raw(improvements);
  expect(queued).toMatchObject({ case: "out", action: "deliver" });
  expect(Object.keys(queued ?? {}).toSorted()).toEqual(
    Object.keys(improvements.columns).toSorted(),
  );
  expect(Object.keys(improvements.columns)).not.toContain("stopReason");
});
