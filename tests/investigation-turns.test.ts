import { describe, expect, it } from "vitest";
import { analyze, record } from "../scripts/investigation-analysis.ts";
import { fixture, retro, sample } from "./investigation-fixtures.ts";

// Two long notes share the 2,586 characters left after the short notes and redaction.
const clippedNote = (letter: string) => letter.repeat(646) + " [omitted] " + letter.repeat(636);

describe("Retro after a correction", () => {
  it("keeps the first verdict of each role with the proposal and its follow-up", () => {
    const { io } = fixture();
    const pending = {
      state: "observing",
      outcomeState: "closed",
      project: "app",
      improvement: "c-000020",
      outcome: "c-000021",
      signal: "Check the first verifier decision on each delivery",
    };
    const verdicts = Array.from({ length: 12 }, (_, i) => ({
      reader: i === 4 ? "verifier" : i === 5 ? "architect" : "reviewer",
      fact: "f-" + (100000 + i),
      round: "f-" + (200000 + i),
      case: "c-" + (300000 + i),
      verdict: i === 0 ? "Reopen" : "Ready",
    }));
    const result = analyze(retro, {
      ...io,
      closedAt: () => 1,
      query: ([view]) =>
        view === "improvement-history"
          ? [pending]
          : [{ ...sample, at: 100, elapsedMs: 20, verdicts }],
      ask(prompt, context) {
        expect(context).toHaveProperty("verdictCount", 12);
        expect(record(context)["verdicts"]).toEqual([
          ...verdicts.slice(0, 6),
          ...verdicts.slice(-4),
        ]);
        return {
          ...io.ask(prompt, context),
          observation: "First verifier accepted the proof.",
          proposal: {
            key: "coverage",
            target: "api",
            title: "Record coverage",
            change: "Name the check",
            doneWhen: "One recorded check",
            subtraction: "Remove guesswork",
            risk: "hygiene",
            baseline: "One verifier round",
            signal: pending.signal,
            criterion: "Coverage recorded",
            category: "process",
          },
        };
      },
    });
    for (const key of ["observation", "proposal"]) {
      const evidence = record(result[key])["evidence"];
      if (!Array.isArray(evidence)) throw new Error("Missing evidence");
      expect(
        evidence.filter((entry) => String(record(entry)["title"]).startsWith("First ")),
      ).toEqual([
        { kind: "fact", id: "f-100000", title: "First reviewer verdict · Reopen" },
        { kind: "fact", id: "f-100004", title: "First verifier verdict · Ready" },
        { kind: "fact", id: "f-100005", title: "First architect verdict · Ready" },
      ]);
    }
  });
  it("keeps the first lead's acceptance check in the report without prompting the interview", () => {
    const { io } = fixture();
    const why = "x".repeat(420) + " Compare the whole output. " + "y".repeat(420);
    const decisions = ["architect", "lead", "builder", "lead"].map((role, i) => ({
      role,
      fact: "f-00002" + i,
      decisions: [
        { decision: "Compare", why: "/home/.../notes" },
        { decision: "Keep both runs", why },
      ],
    }));
    const seen: boolean[] = [];
    analyze(retro, {
      ...io,
      data: (id) => ({ ...io.data(id), decisions }),
      ask(prompt, context) {
        const report = "basis" in context;
        seen.push(report);
        expect(context).toHaveProperty("decisions.1.choices.0.why", "[private path]");
        for (const i of [0, 1, 2, 3]) {
          expect(context).toHaveProperty(
            "decisions." + i + ".choices.1.why",
            report && i === 1 ? why : expect.stringContaining("[omitted]"),
          );
        }
        return io.ask(prompt, context);
      },
    });
    expect(seen).toEqual([false, true]);
  });
  it("uses space left by short findings without changing the order or the review budget", () => {
    const { io } = fixture();
    const row = { case: "c-000005", title: "Check scope" };
    const details = [
      "a".repeat(1600),
      "b".repeat(1000),
      "/home/.../project/file",
      "c".repeat(1500),
    ];
    const priorFindings = [1900, 1300, 1310, 1350, 1200].map((n, i) => ({
      title: `Check ${i}`,
      detail: "d".repeat(n),
    }));
    const findings = details.map((detail) => ({ title: row.title, detail }));
    analyze(retro, {
      ...io,
      query: () => [{ ...sample, findings: details.map(() => row) }],
      data(id) {
        const base = { ...io.data(id), round: "f-000032" };
        return id === sample.case
          ? { ...base, priorFindings }
          : { ...base, outcome: sample.case, findings };
      },
      ask(prompt, context) {
        if ("response" in context) {
          expect(record(context)["leadCorrectionRequests"]).toEqual(priorFindings);
          expect(record(context)["earlierFindings"]).toEqual(
            [clippedNote("a"), details[1], "[private path]", clippedNote("c")].map((detail) => ({
              ...row,
              detail,
            })),
          );
        }
        return io.ask(prompt, context);
      },
    });
  });

  it.each([1, 4, 7])("keeps the acceptance step at the end of %i lead requests", (count) => {
    const { io } = fixture();
    const priorFindings = Array.from({ length: count }, (_, i) => ({
      title: `Check ${i}`,
      detail: "Observed ".padEnd(1500, "x") + " Run the printed command. See /home/.../file",
    }));
    const steps: string[] = [];
    analyze(retro, {
      ...io,
      data: (id) => ({ ...io.data(id), priorFindings }),
      ask(prompt, context) {
        const requests = record(context)["leadCorrectionRequests"];
        if ("response" in context) {
          steps.push("report");
          const end = " Run the printed command. See [private path]";
          const detail =
            count > 6
              ? "Observed ".padEnd(600, "x") + " [omitted] " + end.padStart(589, "x")
              : "Observed ".padEnd(1500, "x") + end;
          expect(requests).toEqual(priorFindings.slice(-6).map(({ title }) => ({ title, detail })));
        } else {
          steps.push("question");
          expect(requests).toBeUndefined();
        }
        return io.ask(prompt, context);
      },
    });
    expect(steps).toEqual(["question", "report"]);
  });

  const first = {
    case: "c-000020",
    reader: "reviewer",
    round: "f-000033",
    fact: "f-000034",
    verdict: "Reopen",
  };
  const last = {
    ...first,
    case: "c-000021",
    round: "f-000040",
    fact: "f-000041",
    verdict: "Ready",
  };
  const note = { case: first.case, title: "Incomplete comparison" };
  const head = "b".repeat(40);
  const fixed = { title: "Check orders", status: "fixed", note: "Private details" };
  const open = { title: "Check invoices", status: "still-open" };
  it.each([
    ["mixed resolutions, reordered", [open, fixed], {}, true],
    ["all fixed and a new finding", [fixed, { ...open, status: "fixed" }], {}, true],
    ["previous round at the same head", [open, fixed], { round: first.round }, false],
    ["other head", [open, fixed], { head: "c".repeat(40) }, false],
    ["other role", [open, fixed], { reader: "architect" }, false],
    ["different verdict", [open, fixed], { caseState: "ready" }, false],
    ["incomplete coverage", [open], {}, false],
    ["unreadable resolution", [null, fixed], {}, false],
    ["duplicate resolution", [fixed, fixed], {}, false],
    ["unknown status", [fixed, { ...open, status: "maybe" }], {}, false],
    ["different requests", [open, fixed], { priorFindings: [open] }, false],
  ] as const)("attributes the current reviewer's answers for %s", (_, answers, patch, linked) => {
    const { io } = fixture();
    const priorFindings = [fixed, open].map(({ title }) => ({ title, detail: "Check both" }));
    const verdicts = [first, { ...last, verdict: "Reopen" }];
    const findings = [{ case: last.case, title: "Another issue" }];
    const reads: string[] = [];
    analyze(retro, {
      ...io,
      query: ([name]) => (name === "retro-window" ? [{ ...sample, verdicts, findings }] : []),
      data(id) {
        reads.push(id);
        const base = { ...io.data(id), round: last.round, head, priorFindings };
        return id === sample.case
          ? base
          : {
              ...base,
              outcome: sample.case,
              reader: "reviewer",
              caseState: "reopen",
              priorResolutions: answers,
              ...patch,
            };
      },
      ask(prompt, input) {
        const expected = priorFindings.map((item) =>
          linked
            ? {
                ...item,
                reviewerCase: last.case,
                reviewerStatus: answers.find((answer) => answer?.title === item.title)?.status,
              }
            : item,
        );
        expect(record(input)["leadCorrectionRequests"]).toEqual(
          "response" in input ? expected : undefined,
        );
        return io.ask(prompt, input);
      },
    });
    expect(reads).toEqual([sample.case, last.case]);
  });
  it.each([
    ["changed code", { head: "a".repeat(40) }, true],
    ["new proof at the same commit", { head }, true],
    ["wrong build", { round: "f-000032" }, false],
    ["wrong role", { reader: "architect" }, false],
    ["wrong answer", { caseState: "ready" }, false],
    ["missing revision", { head: "" }, false],
    ["malformed revision", { head: "abcd" }, false],
    ["inconsistent current revision", { round: last.round, head: "a".repeat(40) }, false],
    ["wrong outcome", { outcome: "c-000012" }, false],
    ["wrong project", { project: "other" }, false],
  ] as const)("checks the recorded verdict for %s", (_, overrides, linked) => {
    const { io } = fixture();
    const reads: string[] = [];
    const original = {
      ...io.data(first.case),
      outcome: sample.case,
      head,
      round: first.round,
      reader: first.reader,
      caseState: "reopen",
      findings: [{ title: note.title, detail: "Missing timings for the last step" }],
      ...overrides,
    };
    analyze(retro, {
      ...io,
      query: ([name]) =>
        name === "retro-window" ? [{ ...sample, verdicts: [first, last], findings: [note] }] : [],
      data: (id) => {
        reads.push(id);
        return id === sample.case ? { ...io.data(id), round: last.round, head } : original;
      },
      ask: (prompt, input) => {
        const base = { ...note, round: first.round, reader: first.reader };
        expect(record(input)["earlierFindings"]).toEqual(
          "response" in input
            ? [
                linked
                  ? {
                      ...base,
                      detail: original.findings[0]?.detail,
                      state: "reopen",
                      reviewedHead: original.head,
                    }
                  : base,
              ]
            : undefined,
        );
        return io.ask(prompt, input);
      },
    });
    expect(reads).toEqual([sample.case, first.case]);
  });
});

const priorInterview = {
  project: retro.project,
  protocol: "retro",
  state: "closed",
  case: "c-000005",
  targetOutcome: sample.case,
  report: { basis: "interview", evidence: [{ kind: "fact", id: "f-000032" }] },
};

describe("Retro turn evidence", () => {
  it("binds a focused question and prior interview to the requested work before a correction", () => {
    const { io, interviews } = fixture();
    const [first] = sample.turns;
    const later = { ...first, seat: "s-000006", fact: "f-000040" };
    const task = {
      ...retro,
      mode: "retro",
      targetOutcome: sample.case,
      targetWork: "f-000032",
      prompt: "What led to the first submission? Compare c-000005.",
    };
    const run = (turns: object[], prior = priorInterview) =>
      analyze(task, {
        ...io,
        query: ([name]) => (name === "retro-window" ? [{ ...sample, turns }, prior] : []),
        ask(instruction, context) {
          expect(context).toMatchObject({
            targetWork: task.targetWork,
            targetTurn: { priorRecords: 0, priorAllocatedUsd: null, allocatedUsd: null },
          });
          return io.ask(instruction, context);
        },
      });
    const both = [...sample.turns, later];
    expect(run(both)).toHaveProperty("report.basis", "records");
    expect(interviews).toEqual([]);
    const other = { basis: "interview", evidence: [{ kind: "fact", id: later.fact }] };
    const fresh = run(both, { ...priorInterview, report: other });
    expect(fresh["summary"]).toContain("Turn f-000032 · unknown. No earlier work records.");
    expect(record(fresh["report"])["evidence"]).toContainEqual(
      expect.objectContaining({ kind: "fact", id: task.targetWork }),
    );
    for (const turns of [[later], [...both, ...sample.turns]])
      expect(() => run(turns)).toThrow("Wrong work");
    expect(interviews).toEqual([["s-000002", task.targetWork, expect.any(String)]]);
  });
  it("separates earlier allocations from the requested turn and later work", () => {
    const { io } = fixture();
    const [turn] = sample.turns;
    for (const [prior, price] of [
      [0.25, 0],
      [null, 2],
      [0.25, null],
    ] as const) {
      const turns = [
        { ...turn, fact: "f-000029", usd: 0 },
        { ...turn, fact: "f-000030", usd: prior },
        { ...turn, fact: "f-000031", role: "lead", usd: 1 },
        { ...turn, result: "limited", usd: price },
        { ...turn, fact: "f-000033", usd: 10 },
      ];
      const seen: boolean[] = [];
      const report = analyze(
        { ...retro, mode: "retro", targetOutcome: sample.case, targetWork: turn.fact },
        {
          ...io,
          query: () => [{ ...sample, turns, usd: prior === null || price === null ? null : 11.25 }],
          ask(instruction, context) {
            seen.push("response" in context);
            expect(record(context)["targetTurn"]).toEqual({
              result: "limited",
              allocatedUsd: price,
              priorRecords: 3,
              priorAllocatedUsd: prior === null ? null : 1.25,
              latestPriorRecords: [
                { fact: "f-000030", role: "builder", allocatedUsd: prior },
                { fact: "f-000031", role: "lead", allocatedUsd: 1 },
              ],
            });
            return io.ask(instruction, context);
          },
        },
      );
      expect(seen).toEqual([false, true]);
      expect(report["summary"]).toContain(
        `Turn ${turn.fact} · ${price === null ? "unknown" : "USD " + price}. Earlier records (3) · ${prior === null ? "unknown" : "USD 1.25"}`,
      );
      expect(report["summary"]).toContain(
        `including builder f-000030 ${prior === null ? "unknown" : "USD 0.25"}, lead f-000031 USD 1`,
      );
      expect(report["summary"]).not.toContain("f-000033");
    }
  });
  it("selects the recorded participant and retains a summary, never the source reply", () => {
    const { io, interviews } = fixture();
    const result = analyze(retro, {
      ...io,
      ask(prompt, context) {
        if ("response" in context) expect(context).toMatchObject({ basis: "interview" });
        return io.ask(prompt, context);
      },
    });
    expect(interviews).toEqual([["s-000002", "f-000032", "What told you it was ready?"]]);
    expect(result["summary"]).toContain("Basis · interview.");
    expect(result["summary"]).not.toContain("Earlier records");
    expect(result["summary"]).toContain("Interview check · Evidence agrees");
    expect(result["summary"]).not.toContain("Ran check");
    expect(result).toMatchObject({
      report: { basis: "interview" },
      interview: { verification: "Evidence agrees" },
    });
    expect(JSON.stringify(result)).not.toContain("Sensitive raw answer");
  });
  it("cites an earlier interview as records instead of asking the same builder again", () => {
    const { io, interviews } = fixture();
    const prior = { ...priorInterview, targetWork: null, summary: "Check /home/.../build" };
    const prompts: object[] = [];
    const run = (change: object, task: object = {}) =>
      analyze(
        { ...retro, ...task },
        {
          ...io,
          query: ([name]) => (name === "retro-window" ? [sample, { ...prior, ...change }] : []),
          ask(prompt, context) {
            prompts.push(context);
            return io.ask(prompt, context);
          },
        },
      );
    for (const targetWork of [null, "f-000032"]) {
      const result = run({
        targetWork,
        conclusion: "See /home/.../build for " + "x".repeat(1500) + " First review reopened.",
      });
      expect(prompts).toHaveLength(1);
      const context = record(prompts.shift());
      expect(context["basis"]).toBe("records");
      const reused = record(context["priorRetro"]);
      expect(reused).toMatchObject({ case: prior.case, summary: "Check [private path]" });
      expect(reused["chiefConclusion"]).toMatch(
        /^See \[private path\] for x+ \[omitted\] x+ First review reopened\.$/u,
      );
      expect(result).not.toHaveProperty("interview");
      expect(record(result["report"])["evidence"]).toContainEqual(
        expect.objectContaining({ kind: "case", id: prior.case }),
      );
    }
    const outcome = { mode: "retro", targetOutcome: sample.case, prompt: "" };
    const full = {
      targetOutcome: null,
      report: {
        basis: "interview",
        evidence: [{ kind: "case", id: sample.case }, ...prior.report.evidence],
      },
    };
    expect(run(full, outcome)).toHaveProperty("report.basis", "records");
    expect(run({}, outcome)).toHaveProperty("report.basis", "records");
    expect(interviews).toEqual([]);
    const different = { kind: "case", id: "c-000099" };
    for (const evidence of [
      prior.report.evidence,
      [different, ...prior.report.evidence],
      [...full.report.evidence, different],
    ]) {
      const report = { ...full.report, evidence };
      expect(run({ ...full, report }, outcome)).toHaveProperty("interview");
    }
    expect(run(full, { ...outcome, prompt: "What changed?" })).toHaveProperty("interview");
    for (const change of [
      { project: "other" },
      { state: "open" },
      { targetOutcome: "c-000099" },
      { targetWork: "f-000009" },
      { report: { ...prior.report, basis: "partial" } },
      { report: { ...prior.report, evidence: [{ kind: "fact", id: "f-000009" }] } },
    ])
      expect(run(change)).toHaveProperty("interview");
    expect(run({}, { targetOutcome: sample.case, prompt: "What changed?" })).toHaveProperty(
      "interview",
    );
  });
  it("uses the cited interview for the same turn in a focused Retro without another planning call", () => {
    const { io, interviews } = fixture();
    const { report } = priorInterview;
    const prior = { ...priorInterview, case: "c-000020", summary: "Checked /home/.../source" };
    const task = {
      ...retro,
      mode: "retro",
      targetOutcome: sample.case,
      prompt: "What changed since c-000020?",
    };
    const prompts: object[] = [];
    const run = (change: object) =>
      analyze(task, {
        ...io,
        query: ([name]) =>
          name === "retro-window"
            ? [
                sample,
                { ...prior, case: "c-000021", summary: "More recent" },
                { ...prior, ...change },
              ]
            : [],
        ask(prompt, context) {
          prompts.push(context);
          return io.ask(prompt, context);
        },
      });
    const result = run({});
    expect(prompts).toMatchObject([
      {
        basis: "records",
        priorRetro: { case: prior.case, summary: "Checked [private path]" },
      },
    ]);
    expect(prompts[0]).not.toHaveProperty("priorRetro.chiefConclusion");
    expect(interviews).toEqual([]);
    expect(result).not.toHaveProperty("interview");
    expect(record(result["report"])["evidence"]).toContainEqual(
      expect.objectContaining({ kind: "case", id: prior.case }),
    );
    for (const change of [
      { case: "c-0000200" },
      { project: "other" },
      { targetOutcome: "c-000003" },
      { state: "open" },
      { report: { ...report, basis: "partial" } },
      { report: { ...report, evidence: [{ kind: "fact", id: "f-000012" }] } },
    ])
      expect(run(change)).toHaveProperty("interview");
  });

  it("prefers new work in a full window even when a covered delivery reopened", () => {
    const { io, interviews } = fixture();
    const fresh = {
      ...sample,
      case: "c-000006",
      turns: [{ ...sample.turns[0], fact: "f-000055" }],
    };
    const rows = [{ ...sample, reopens: 1 }, fresh, priorInterview];
    analyze(retro, { ...io, query: ([name]) => (name === "retro-window" ? rows : []) });
    expect(interviews[0]?.[1]).toBe("f-000055");
  });
  it("keeps denied interviews as evidence gaps and honors the project opt-out", () => {
    const { io, interviews } = fixture();
    const records = analyze({ ...retro, interviews: false }, io);
    expect(records).toHaveProperty("report.basis", "records");
    expect(records["summary"]).toContain("Basis · records.");
    expect(records["summary"]).not.toContain("Interview check");
    expect(interviews).toEqual([]);
    const partial = analyze(retro, { ...io, interview: () => undefined });
    expect(partial).toHaveProperty("report.basis", "partial");
    expect(partial["summary"]).toContain("Basis · partial.");
    expect(partial["summary"]).not.toContain("Interview check");
    expect(() => analyze({ ...retro, targetWork: "f-000097" }, io)).toThrow("Wrong work");
  });
});

describe("Investigation of an improvement outcome", () => {
  const gardener = {
    ...retro,
    ref: "team:s-000003:c-000010:gardener",
    repo: "api",
    mode: "garden",
  };
  const recent = Array.from({ length: 10 }, (_, i) => ({ project: "app", key: "recent-" + i }));
  it.each([
    { task: retro, link: { outcome: sample.case } },
    { task: gardener, link: { outcome: sample.case } },
    {
      task: { ...retro, targetOutcome: sample.case, mode: "retro" },
      link: { cancelledOutcomes: [sample.case] },
    },
  ])("connects $task.ref to $link even when the prompt omits the ID", ({ task, link }) => {
    const { io } = fixture();
    const row =
      "cancelledOutcomes" in link
        ? { ...sample, state: "reading", cancellation: { fact: "f-000040", reason: "Stopped" } }
        : sample;
    const change = "Check state before retrying";
    analyze(
      { ...task, prompt: "Compare with f-000050" },
      {
        ...io,
        query: ([view]) =>
          view === "improvement-history"
            ? [
                ...recent,
                { project: "other", ...link, change: "private-change" },
                { project: "app", ...link, change },
                { project: "app", proposal: "f-000050" },
              ]
            : [row],
        ask(prompt, context) {
          const history = record(context)["history"];
          expect(history).toHaveLength(10);
          expect(history).toMatchObject([
            { proposal: "f-000050" },
            { ...link, change },
            ...recent.slice(0, 8).map(({ key }) => ({ key })),
          ]);
          return io.ask(prompt, context);
        },
      },
    );
  });
});

describe("Evidence at the cut", () => {
  it("uses spare assignment space for the acceptance check before and after the interview", () => {
    const { io } = fixture();
    const doneWhen = "Reject invalid orders.";
    const check = "Change the incoming order and keep the expected result fixed.";
    const approvalTerms = "Setup. ".repeat(210) + check + " Evidence.".repeat(90) + " Stop.";
    const stages: boolean[] = [];
    analyze(retro, {
      ...io,
      data: (id) => ({ ...io.data(id), doneWhen, approvalTerms }),
      ask(prompt, context) {
        stages.push("basis" in context);
        const terms = String(record(context)["approvalTerms"]);
        expect(context).toHaveProperty("assignment", doneWhen);
        expect(terms).toContain(check);
        expect(terms).toMatch(/^Setup\..*\[omitted\].*Stop\.$/u);
        expect(terms.length + doneWhen.length).toBeLessThanOrEqual(2400);
        return io.ask(prompt, context);
      },
    });
    expect(stages).toEqual([false, true]);
  });
  it("does not turn a line range into a different location in a decision", () => {
    const { io } = fixture();
    const before = "See ".padEnd(490, " ");
    const decision = before + "guide.md:156-164";
    analyze(retro, {
      ...io,
      data: (id) => ({
        ...io.data(id),
        decisions: [{ role: "lead", fact: "f-000030", decisions: [{ decision }] }],
      }),
      ask(prompt, context) {
        expect(context).toMatchObject({ decisions: [{ choices: [{ decision: before }] }] });
        return io.ask(prompt, context);
      },
    });
  });

  it.each([
    ["141", "11241,5"],
    ["host.md:156-164", "c-001363"],
    ["4.25%", "f-000032"],
  ])("omits partial values in %s and %s", (left, right) => {
    const { io } = fixture();
    const start = "Observed ".padEnd(210 - left.length + 1, " ");
    const end = " ms elapsed".padEnd(199 - right.length + 1, " ");
    const reason = start + left + " more ".repeat(20) + right + end;
    const complete =
      " ".repeat(210 - left.length) + left + " more ".repeat(20) + right + end.slice(0, -1);
    analyze(retro, {
      ...io,
      query: ([view]) =>
        view === "improvement-history"
          ? [
              { project: "app", reason },
              { project: "app", reason: complete },
            ]
          : [sample],
      ask(prompt, context) {
        const input = record(context);
        const history = input["history"];
        if (!Array.isArray(history)) throw new Error("Missing history");
        const clipped = String(record(history[0])["reason"]);
        expect(clipped.trim().replace(/ +/gu, " ")).toBe("Observed [omitted] ms elapsed");
        const kept = String(record(history[1])["reason"]);
        expect(kept).toContain(left + " [omitted] " + right);
        expect(kept.length).toBeLessThanOrEqual(420);
        return io.ask(prompt, context);
      },
    });
  });
});
