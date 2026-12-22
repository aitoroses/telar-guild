import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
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
  const rows = (view: typeof improvements) =>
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
  return { add, run, rows, record };
}

describe("improvement views", () => {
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
    add("check", "area", "retro", "closed", { observations });
    expect(rows(improvements)).toMatchObject([
      {
        action: "wait",
        state: "observing",
        after: [],
        observationReason: "Need more deliveries",
        observations: [observations[3]],
      },
    ]);
    expect(rows(improvementHistory)[0]).toMatchObject({ result: "Ineffective" });
  });
  it("observationCount equals the eligible observations the row and the history list", () => {
    const { add, run, rows, record } = trail();
    run(
      "r",
      "closed",
      ["p0", "p2"],
      [decision("p0", "Accept"), decision("p2", "Accept")],
      "alpha",
      "retro",
    );
    record("early-opened", "early", "case-opened");
    for (const [imp, proposal] of [
      ["none", "p0"],
      ["two", "p2"],
    ] as const) {
      add(imp, "area", "improvement", "observing", { run: "r", proposal });
      add(imp + "-delivery", imp, "outcome", "closed", {});
      record(imp + "-shipped", imp + "-delivery", "case-closed");
    }
    const samples = [
      ["early", "alpha"],
      ["foreign", "beta"],
      ["a", "alpha"],
      ["b", "alpha"],
    ] as const;
    for (const [id, project] of samples) {
      add(id, null, "outcome", "closed", { project });
      if (id !== "early") record(id + "-opened", id, "case-opened");
      record(id + "-closed", id, "case-closed");
    }
    const observations = ["early", "foreign", "a", "a", "b"].map((sample, i) => {
      record("reading-" + i, "check", "answer-recorded");
      return {
        improvement: "two",
        sample,
        observation: "Two rounds",
        evidence,
        fact: "reading-" + i,
      };
    });
    add("check", "area", "retro", "closed", { observations });
    const listed = (view: typeof improvements) =>
      rows(view) as readonly {
        improvement: string | null;
        observationCount: number;
        observations: readonly unknown[];
        riskAndObservations: string;
      }[];
    const counts = (view: typeof improvements) =>
      Object.fromEntries<number>(
        listed(view).map((r) => [String(r.improvement), r.observationCount]),
      );
    const lengths = (view: typeof improvements) =>
      Object.fromEntries<number>(
        listed(view).map((r) => [String(r.improvement), r.observations.length]),
      );
    expect(counts(improvements)).toEqual({ none: 0, two: 2 });
    expect(counts(improvements)).toEqual(lengths(improvements));
    expect(counts(improvementHistory)).toEqual(lengths(improvementHistory));
    expect(counts(improvementHistory)).toEqual(counts(improvements));
    expect(listed(improvements).map((r) => r.riskAndObservations)).toEqual([
      "hygiene · observations 2",
      "hygiene · observations 0",
    ]);
    expect(improvements.show).toEqual(["case", "action", "title", "riskAndObservations"]);
    expect(improvements.show).not.toContain("observations");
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
