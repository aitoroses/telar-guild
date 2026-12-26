import { describe, expect, it } from "vitest";
import { analyze, record } from "../scripts/investigation-analysis.ts";
import { fixture, retro, sample } from "./investigation-fixtures.ts";

const garden = { ...retro, ref: "team:s-000003:c-000010:gardener", repo: "api" };
const batch = (role: string, fact: string) => ({
  role,
  fact,
  decisions: [
    {
      decision: role === "lead" ? "Use a narrower fix" : "Stop",
      why: "Observed the failure",
      extra: "private-message",
    },
  ],
});
describe("investigation evidence", () => {
  it("keeps report scope in the final analysis of directed work", () => {
    for (const task of [retro, garden]) {
      for (const prompt of ["Report only. What should we measure next?", ""]) {
        const { io } = fixture();
        const seen: boolean[] = [];
        analyze(
          { ...task, prompt },
          {
            ...io,
            ask(instruction, context) {
              const planning = instruction.includes("open question");
              const scoped = instruction.includes("keep recommendations in summary");
              expect(context).not.toHaveProperty("targetTurn");
              if (!planning) seen.push(scoped);
              if (planning) expect(scoped).toBe(false);
              if (scoped) {
                expect(context).toMatchObject({ objective: prompt });
                expect(instruction).toContain("return proposal null");
                expect(instruction).toContain("A ban on implementation alone");
              }
              return io.ask(instruction, context);
            },
          },
        );
        expect(seen).toEqual([Boolean(prompt)]);
      }
    }
  });
  it("checks visibility and closure before interviewing and passes the focused question", () => {
    const { io, interviews } = fixture();
    const task = { ...retro, targetOutcome: sample.case, prompt: "What made the handoff unclear?" };
    expect(() => analyze(task, { ...io, query: () => [{ ...sample, state: "reading" }] })).toThrow(
      "eligible",
    );
    expect(interviews).toHaveLength(0);
    analyze(task, {
      ...io,
      ask(instruction, evidence) {
        expect(evidence).toMatchObject({ objective: task.prompt, buildHead: "revision" });
        expect(evidence).not.toHaveProperty("revision");
        return io.ask(instruction, evidence);
      },
    });
    expect(interviews).toHaveLength(1);
  });
  it.each([
    ["Explain the delivery", [1, 2, 6, 7, 8, 9, 10]],
    [
      "Compare f-000005 with f-000007 and f-000005. Ignore f-000030 and f-0000041.",
      [1, 2, 5, 7, 8, 9, 10],
    ],
    ["Compare f-000003 f-000004 f-000005 f-000006 f-000007.", [1, 2, 4, 5, 6, 7, 10]],
  ] as const)("samples the same seven decisions for both passes of %s", (prompt, expected) => {
    const { io } = fixture();
    const decisions = Array.from({ length: 10 }, (_, i) =>
      batch("lead", "f-" + String(i + 1).padStart(6, "0")),
    );
    let passes = 0;
    analyze(
      { ...retro, mode: "retro", targetOutcome: sample.case, prompt },
      {
        ...io,
        data: (id) => {
          expect(id).toBe(sample.case);
          return { ...io.data(id), decisions };
        },
        ask(instruction, context) {
          expect(context).toMatchObject({
            decisions: expected.map((i) => ({ fact: decisions[i - 1]?.fact })),
          });
          passes++;
          return io.ask(instruction, context);
        },
      },
    );
    expect(passes).toBe(2);
  });
  it("keeps final limits and corrections within each excerpt budget", () => {
    const { io } = fixture();
    const prefix = "Start here " + "x".repeat(3100) + " /home/.../private-scope/notes ";
    const path = "/home/.../" + "private".repeat(145);
    const approvalTerms =
      "Only the test. " + "Evidence. ".repeat(120) + path + " Stop before another build.";
    const rule = "Only compare runs with matching workloads.";
    const why = "x".repeat(1200) + rule + "y".repeat(330);
    const stop = { decision: "Proceed", why: prefix + "Only the base passed." };
    analyze(retro, {
      ...io,
      data: (id) => ({
        ...io.data(id),
        approvalTerms,
        doneWhen: prefix + "Record both results",
        decisions: [
          { ...batch("architect", "f-000029"), decisions: [{ decision: "Compare runs", why }] },
          { ...batch("lead", "f-000030"), decisions: [stop, stop, stop, stop] },
          { ...batch("builder", "f-000031"), decisions: [stop] },
        ],
      }),
      interview: () => prefix + "I corrected the second result",
      ask(prompt, context) {
        const input = record(context);
        expect(input["assignment"]).toMatch(/^Start here .*\[omitted\].*Record both results$/u);
        expect(String(input["assignment"]).length).toBeLessThanOrEqual(1200);
        const text = input["approvalTerms"];
        expect(text).toMatch(
          /^Only the test\..*\[omitted\].*\[private path\] Stop before another build\.$/u,
        );
        expect(text).toHaveLength(1200);
        expect(text).not.toContain("privateprivate");
        expect(input).toHaveProperty(
          "decisions.2.choices.0.why",
          expect.stringMatching(/^Start here .*\[omitted\].*Only the base passed\.$/u),
        );
        expect(input).toHaveProperty("decisions.0.choices.0.why", expect.stringContaining(rule));
        const leadLimit = "basis" in context ? 819 : 326;
        expect(input).toHaveProperty("decisions.1.choices.3.why.length", leadLimit);
        expect(input).toHaveProperty("decisions.2.choices.0.why.length", 1306);
        if ("basis" in context) {
          expect(input["response"]).toMatch(
            /^Start here .*\[omitted\].*I corrected the second result$/u,
          );
          expect(String(input["response"]).length).toBeLessThanOrEqual(3000);
        }
        return io.ask(prompt, context);
      },
    });
  });
  it.each([retro, garden])("keeps the baseline in a named comparison for $ref", (task) => {
    const { io } = fixture();
    const reason = "a".repeat(1100) + " measured 27 ms /Users/.../log " + "b".repeat(1200);
    const recent = Array.from({ length: 10 }, (_, i) => ({
      project: "app",
      key: "recent-" + i,
      reason: "start" + "x".repeat(600) + "stop",
    }));
    analyze(
      { ...task, prompt: "Compare with c-000042." },
      {
        ...io,
        query: ([view]) =>
          view === "improvement-history"
            ? [...recent, { project: "app", run: "c-000042", reason }]
            : [sample],
        ask(prompt, context) {
          const history = record(context)["history"];
          if (!Array.isArray(history)) throw new Error("Missing history");
          const reasons = history.map((row: unknown) => String(record(row)["reason"]));
          expect(reasons).toHaveLength(10);
          expect(reasons[0]).toContain("measured 27 ms [private path]");
          expect(reasons.slice(1).every((text) => /^start.*stop$/u.test(text))).toBe(true);
          expect(reasons.join("").length).toBeLessThanOrEqual(4200);
          return io.ask(prompt, context);
        },
      },
    );
  });
  it.each([retro, garden])("prioritizes same-project history cited by $ref", (task) => {
    const { io } = fixture();
    const recent = Array.from({ length: 10 }, (_, i) => ({ project: "app", key: "recent-" + i }));
    analyze(
      { ...task, prompt: "Compare f-000001 and c-000002 with c-000003 and c-000041." },
      {
        ...io,
        query: ([view]) =>
          view === "improvement-history"
            ? [
                ...recent,
                { project: "other", outcome: "c-000003", change: "private-scope" },
                {
                  project: "app",
                  cancelledOutcomes: ["c-000040", "c-000041"],
                  reason: "Stopped after measurement",
                },
                { project: "app", proposal: "f-000001", change: "Record the check" },
                {
                  project: "app",
                  outcome: "c-000002",
                  change: "Check /Users/.../private-scope/log",
                },
              ]
            : [sample],
        ask(prompt, context) {
          const history = record(context)["history"];
          expect(history).toHaveLength(10);
          expect(history).toContainEqual(
            expect.objectContaining({ proposal: "f-000001", change: "Record the check" }),
          );
          expect(history).toContainEqual(
            expect.objectContaining({ outcome: "c-000002", change: "Check [private path]" }),
          );
          expect(history).toContainEqual(expect.objectContaining({ key: "recent-0" }));
          expect(history).toContainEqual(
            expect.objectContaining({
              cancelledOutcomes: ["c-000041"],
              reason: "Stopped after measurement",
            }),
          );
          expect(JSON.stringify(history)).not.toContain("private-scope");
          return io.ask(prompt, context);
        },
      },
    );
  });
  it("keeps the requested attempts in view when the interview uses a later turn", () => {
    const { io, interviews } = fixture();
    const decisions = [
      batch("builder", "f-000014"),
      batch("lead", "f-000015"),
      batch("builder", "f-000020"),
      batch("builder", "f-000027"),
    ];
    const prompt = "Compare f-000014 and f-000020 against f-000015. Check f-000014 and f-0000270.";
    analyze(
      { ...retro, mode: "retro", targetOutcome: sample.case, prompt },
      {
        ...io,
        data: (id) => ({ ...io.data(id), decisions }),
        ask(instruction, context) {
          expect(context).toMatchObject({
            requestedRoleDecisions: ["f-000014", "f-000020"],
            decisions: decisions.map(({ fact }) => ({ fact })),
          });
          return "response" in context
            ? io.ask(instruction, context)
            : { question: "Why f-000014 in c-000004?" };
        },
      },
    );
    expect(interviews).toEqual([["s-000002", "f-000032", expect.stringContaining("evidence")]]);
    expect(interviews[0]?.[2]).not.toMatch(/[fc]-\d+/u);
  });
  it("offers Garden the verified integration alongside the submitted revision", () => {
    const { io } = fixture();
    const merged = { commit: "b".repeat(40), fact: "f-000077" };
    const seen: unknown[] = [];
    const file = { kind: "file", id: "docs/reference/api.md" };
    const evidence = [file, file, { kind: "case", id: "c-000020" }];
    for (const [task, reference] of [
      [garden, merged],
      [garden, null],
      [retro, merged],
    ] as const) {
      analyze(task, {
        ...io,
        data: (id) => ({
          ...io.data(id),
          decisions: [
            {
              role: "lead",
              fact: "f-000018",
              decisions: [{ evidence: [{ ...file, id: "elsewhere.md" }] }],
            },
            {
              role: "builder",
              fact: "f-000019",
              decisions: [{ evidence, decision: "mentioned.md" }],
            },
          ],
        }),
        query: ([name]) =>
          name === "improvement-history" ? [] : [{ ...sample, merged: reference }],
        source(repo, revision, integration, files) {
          seen.push([repo, revision, integration, files]);
          return io.source(repo, revision);
        },
      });
    }
    expect(seen).toEqual([
      ["api", "revision", merged.commit, [file.id]],
      ["api", "revision", undefined, undefined],
      ["api", "revision", undefined, undefined],
    ]);
    expect(() =>
      analyze(garden, {
        ...io,
        query: () => [{ ...sample, merged: { ...merged, commit: "main" } }],
      }),
    ).toThrow("Invalid integration reference");
  });
  it("uses the verified integration as a separate source from the build head", () => {
    const { io } = fixture();
    const merged = { commit: "b".repeat(40), fact: "f-000077" };
    const result = analyze(retro, {
      ...io,
      query: () => [{ ...sample, merged }],
      data: () => ({ ...io.data(sample.case), decisions: [batch("lead", "f-000076")] }),
      ask(instruction, evidence) {
        expect(evidence).toMatchObject({ buildHead: "revision", merged });
        return io.ask(instruction, evidence);
      },
    });
    expect(result["summary"]).toContain("Integrated · bbbbbbbb (f-000077).");
    expect(record(result["report"])["evidence"]).toEqual(
      expect.arrayContaining([
        { kind: "fact", id: "f-000076", title: "Latest recorded decision" },
        { kind: "fact", id: merged.fact, title: "Verified integration" },
        { kind: "commit", id: merged.commit, title: "Integrated revision" },
      ]),
    );
    expect(analyze(retro, io)["summary"]).not.toContain("Integrated ·");
  });
  it("keeps revision claims out of the analyst's assessment", () => {
    const { io } = fixture();
    const merged = { commit: "b".repeat(40), fact: "f-000077" };
    const answer = (summary: string) =>
      analyze(retro, {
        ...io,
        query: () => [{ ...sample, merged }],
        data: () => ({ ...io.data(sample.case), head: "a".repeat(40) }),
        ask: (prompt, context) => ({ ...io.ask(prompt, context), summary }),
      })["summary"];
    const result = answer("The reviewer checked the fix. Merged at aaaaaaaa. No new issue.");
    expect(result).toContain("Integrated · bbbbbbbb (f-000077).");
    expect(result).toContain("The reviewer checked the fix.");
    expect(result).toContain("No new issue.");
    expect(result).not.toContain("aaaaaaaa");
    expect(answer("Merged at bbbbbbb (f-000076).")).not.toContain("f-000076");
    expect(answer("Checked 12345678 files.")).toContain("12345678 files");
  });
  it.each(["abandoned", "escalation-closed"])(
    "learns why a named attempt ended in %s without counting it as delivery",
    (state) => {
      const { io, interviews } = fixture();
      const task = { ...retro, mode: "retro", targetOutcome: sample.case, prompt: "What helped?" };
      const reason = "The change increased CPU time";
      const inputs = {
        ...io,
        query: ([view]: string[]) =>
          view === "improvement-history"
            ? [
                {
                  project: "app",
                  state: "observing",
                  outcomeState: "closed",
                  outcome: "c-000001",
                  outcomeClosedSeq: 2,
                },
              ]
            : [{ ...sample, state, openedSeq: 3 }],
        data: () => ({
          project: "app",
          repo: "api",
          abandonedReason: reason,
          round: "f-000014",
          resultKind: "built",
        }),
        ask(instruction: string, evidence: object) {
          expect(record(evidence)["submission"]).toBeUndefined();
          expect(record(evidence)["reviewedBuild"]).toBeUndefined();
          expect(record(evidence)["cancellation"]).toBeUndefined();
          expect(evidence).not.toHaveProperty("follow");
          if ("response" in evidence) expect(evidence).toMatchObject({ stop: { state, reason } });
          else expect(JSON.stringify(evidence)).not.toContain(reason);
          return io.ask(instruction, evidence);
        },
      };
      for (const other of [
        retro,
        garden,
        { ...task, prompt: "" },
        { ...task, targetOutcome: "other" },
      ])
        expect(() => analyze(other, inputs)).toThrow("eligible");
      expect(interviews).toHaveLength(0);
      const result = analyze(task, inputs);
      expect(interviews).toHaveLength(1);
      expect(result["summary"]).toContain("Stopped · " + state);
      expect(result).not.toHaveProperty("observation");
    },
  );
  it("learns from an explicitly focused withdrawal without treating it as delivery", () => {
    const { io, interviews } = fixture();
    const cancellation = {
      fact: "f-000040",
      reason: "Below the agreed threshold",
      withdrawal: { fact: "f-000039", role: "chief-of-staff" },
      pendingWait: { fact: "f-000038", role: "lead", onParent: 1, untilCancellationMs: 321 },
    };
    const withdrawn = { ...sample, state: "reading", cancellation };
    const task = { ...retro, mode: "retro", targetOutcome: sample.case, prompt: "What changed?" };
    const inputs = {
      ...io,
      query: () => [withdrawn],
      ask(instruction: string, evidence: object) {
        expect(evidence).toMatchObject({ recordedOutcomeUsd: null });
        expect(record(evidence)["cancellation"]).toEqual(
          "response" in evidence ? cancellation : { fact: cancellation.fact },
        );
        expect(evidence).not.toHaveProperty("follow");
        return io.ask(instruction, evidence);
      },
    };
    const wrongTarget = { ...task, targetOutcome: "other" };
    for (const other of [retro, garden, { ...task, prompt: "" }, wrongTarget])
      expect(() => analyze(other, inputs)).toThrow("eligible");
    expect(interviews).toHaveLength(0);
    const result = analyze(task, inputs);
    expect(result["summary"]).toContain("elapsed time unknown · subtotal unknown.");
    expect(result["summary"]).toContain(
      "lead wait on parent (f-000038) · 321 ms before cancellation",
    );
    const facts = [sample.case, cancellation.fact, "f-000038", "f-000039", "f-000032"];
    expect(result).toMatchObject({ report: { evidence: facts.map((id) => ({ id })) } });
    expect(interviews).toHaveLength(1);
    expect(result).not.toHaveProperty("observation");
  });

  it("checks a withdrawal against its own last review and the full authorization", () => {
    const { io } = fixture();
    const task = { ...retro, mode: "retro", targetOutcome: sample.case, prompt: "What changed?" };
    const latest = "c-000008";
    const title = "Missing check";
    const finding = { title, detail: "Check now runs. See /home/.../out", extra: "private-log" };
    const review = {
      ...io.data(latest),
      outcome: sample.case,
      round: "f-000032",
      findings: [finding],
    };
    const row = {
      ...sample,
      state: "reading",
      elapsedMs: 12000,
      usd: 1.25,
      cancellation: { fact: "f-000045" },
      findings: [
        { case: "c-000006", title },
        { case: latest, title },
      ],
    };
    for (const change of [
      {},
      { project: "other" },
      { outcome: "other" },
      { head: "old" },
      { round: "old" },
      { findings: [{ ...finding, title: "Another check" }] },
      null,
    ]) {
      const reads: string[] = [];
      const stop = "Verify input. ".repeat(32) + "Stop if the receipt is absent.";
      const choices = ["Plan", "Check", "Prerequisite", stop, "Limit"].map((decision) => ({
        decision,
        why: "Required",
      }));
      const result = analyze(task, {
        ...io,
        query: () => [row],
        data(id) {
          reads.push(id);
          if (id === sample.case)
            return {
              ...io.data(id),
              round: review.round,
              decisions: [{ ...batch("lead", "f-000030"), decisions: choices }],
            };
          if (!change) throw new Error("Missing");
          return { ...review, ...change };
        },
        ask(prompt, context) {
          const current = change && !Object.keys(change).length;
          expect(context).toMatchObject({
            recordedOutcomeUsd: 1.25,
            outcomeElapsedMs: 12000,
            decisions: [{ choices }],
            earlierFindings:
              "response" in context
                ? [
                    row.findings[0],
                    current
                      ? { case: latest, title, detail: "Check now runs. See [private path]" }
                      : row.findings[1],
                  ]
                : undefined,
          });
          return io.ask(prompt, context);
        },
      });
      expect(reads).toEqual([sample.case, latest]);
      expect(result["summary"]).toContain(
        "Outcome and children · 12000 ms elapsed · USD 1.25 subtotal.",
      );
    }
  });

  it("anchors a follow-up to the first review and distinguishes later verdicts", () => {
    const { io } = fixture();
    const first = { case: "c-000005", reader: "reviewer", round: "f-000013" };
    const last = { case: "c-000006", reader: "reviewer", round: "f-000016" };
    const verdicts = [
      { ...first, fact: "f-000015", verdict: "Reopen" },
      { ...last, fact: "f-000017", verdict: "Ready" },
    ];
    const title = "Stale example";
    const findings = [{ case: first.case, title }];
    const built = { head: "a".repeat(40), round: last.round, resultKind: "built" };
    const priorFindings = [{ title }, { title: "Test restart" }];
    const change = { project: "app", improvement: "c-000001", outcome: "c-000002" };
    const follow = { ...change, state: "observing", outcomeState: "closed" };
    const delivery = { ...sample, at: 100, elapsedMs: 20, verdicts, findings };
    const result = analyze(retro, {
      ...io,
      data: () => ({ ...io.data(sample.case), ...built, priorFindings }),
      closedAt: () => 1,
      query: ([view]) => (view === "improvement-history" ? [follow] : [delivery]),
      ask(prompt, context) {
        expect(context).toMatchObject({
          verdicts,
          submission: { round: last.round },
          earlierFindings: "response" in context ? [{ ...first, title }] : undefined,
        });
        return {
          ...io.ask(prompt, context),
          summary: "Reviewer c-000005 asked for both. Ready on aaaaaaaa. CI was still running.",
          verification: "f-000015 raised both. c-000005 agrees. See c-000051.",
          observation: "No unsupported acceptance",
        };
      },
    });
    expect(result["summary"]).toContain(
      "Reviews · reviewer Reopen (c-000005, f-000015) → reviewer Ready (c-000006, f-000017).",
    );
    expect(result["summary"]).toContain("[Revision statement omitted.] CI was still running.");
    expect(result["summary"]).toContain(
      "Findings · c-000005 — Stale example. Lead requests · Stale example | Test restart.",
    );
    expect(result["summary"]).not.toContain("asked for both");
    expect(record(result["interview"])["verification"]).toBe(
      "[See recorded reviews.] See c-000051.",
    );
    expect(record(result["observation"])["evidence"]).toContainEqual({
      kind: "fact",
      id: "f-000015",
      title: "First reviewer verdict · Reopen",
    });
  });

  it("marks the gap between early and recent verdicts on long outcomes", () => {
    const { io } = fixture();
    const verdicts = Array.from({ length: 10 }, (_, i) => ({
      case: "c-00001" + String(i),
      reader: i === 4 ? "reviewer" : "architect",
      round: "f-00002" + String(i),
      fact: "f-00003" + String(i),
      verdict: i === 9 ? "Ready" : "Reopen",
    }));
    const result = analyze(retro, { ...io, query: () => [{ ...sample, verdicts }] });
    expect(result["summary"]).toContain("reviewer Reopen (c-000014, f-000034) → … → architect");
    expect(result["summary"]).not.toContain("f-000035");
    expect(result["summary"]).toContain("architect Ready (c-000019, f-000039).");
    expect(analyze(retro, io)["summary"]).not.toContain("Reviews ·");
  });

  it("uses the last matching review on closed outcomes for Retro only", () => {
    const { io } = fixture();
    const row = { case: "c-000008", title: "Check completed" };
    const detail = "Median 12 ms. " + "Observation. ".repeat(100) + " Local check unavailable.";
    for (const task of [retro, garden]) {
      const reads: string[] = [];
      analyze(task, {
        ...io,
        query: () => [{ ...sample, findings: [row] }],
        data(id) {
          reads.push(id);
          const base = { ...io.data(id), round: "f-000032" };
          return id === sample.case
            ? base
            : {
                ...base,
                outcome: sample.case,
                caseState: "ready",
                reader: "reviewer",
                findings: [{ title: row.title, detail }],
              };
        },
        ask(prompt, context) {
          const findings = record(context)["earlierFindings"];
          if (!("response" in context)) expect(findings).toBeUndefined();
          else if (task === retro) {
            expect(findings).toEqual([{ ...row, detail, state: "ready", reader: "reviewer" }]);
          } else expect(findings).toEqual([row]);
          return io.ask(prompt, context);
        },
      });
      expect(reads).toEqual(task === retro ? [sample.case, row.case] : [sample.case]);
    }
  });

  it("keeps the verifier's expectations and reported work separate from the last review", () => {
    const round = "f-000032";
    const verifier = {
      case: "c-000005",
      reader: "verifier",
      round,
      fact: "f-000034",
      verdict: "Ready",
    };
    const note = { case: "c-000006", title: "Check scope" };
    const expected = "Identical output";
    const title = "Compared rows on both versions";
    for (const scope of ["current", "earlier", "mismatch", "unavailable", "garden"]) {
      const { io } = fixture();
      const reads: string[] = [];
      const verdict = scope === "earlier" ? { ...verifier, round: "f-000030" } : verifier;
      analyze(scope === "garden" ? garden : retro, {
        ...io,
        query: () => [{ ...sample, findings: [note], verdicts: [verdict] }],
        data(id) {
          reads.push(id);
          const base = { ...io.data(id), round, outcome: sample.case };
          if (id === sample.case) return base;
          if (id === note.case)
            return { ...base, findings: [{ title: note.title, detail: "Scope changed" }] };
          if (scope === "unavailable") throw new Error("Missing reading");
          return {
            ...base,
            reader: "verifier",
            caseState: "ready",
            head: scope === "mismatch" ? "other" : "revision",
            proofChecks: [{ expected, command: "private-command", setup: "private-setup" }],
            ran: [{ title, id: "private-id" }, { title: "One extra control" }],
          };
        },
        ask(prompt, context) {
          const proof = record(context)["verifierProof"];
          if ("response" in context && scope !== "garden") {
            expect(record(context)["earlierFindings"]).toEqual([
              { ...note, detail: "Scope changed" },
            ]);
            if (scope === "current") {
              expect(proof).toMatchObject({
                case: verifier.case,
                round,
                expected: [expected],
                reported: [title, "One extra control"],
              });
            } else expect(proof).toBeUndefined();
          } else expect(proof).toBeUndefined();
          return io.ask(prompt, context);
        },
      });
      expect(reads.filter((id) => id === verifier.case)).toHaveLength(
        scope === "earlier" || scope === "garden" ? 0 : 1,
      );
    }
  });

  it("reads a final verifier once and bounds both lists even on a clean verdict", () => {
    const { io } = fixture();
    const round = "f-000032";
    const verdict = {
      case: "c-000005",
      reader: "verifier",
      round,
      fact: "f-000034",
      verdict: "Ready",
    };
    const note = { case: verdict.case, title: "Advice" };
    const long = "Run " + "x".repeat(900) + " /home/.../private-file end";
    for (const findings of [[], [note]]) {
      const reads: string[] = [];
      analyze(retro, {
        ...io,
        query: () => [{ ...sample, findings, verdicts: [verdict] }],
        data(id) {
          reads.push(id);
          return {
            ...io.data(id),
            round,
            outcome: sample.case,
            reader: "verifier",
            caseState: "ready",
            findings: [{ ...note, detail: "No unexpected changes" }],
            proofChecks: Array.from({ length: 11 }, () => ({ expected: long })),
            ran: [{ title: long }],
          };
        },
        ask(prompt, context) {
          if ("response" in context) {
            const proof = record(record(context)["verifierProof"]);
            expect(proof).toMatchObject({ checkCount: 11, reportCount: 1 });
            expect(proof["expected"]).toHaveLength(10);
            expect(JSON.stringify(proof)).toContain("[private path] end");
            expect(JSON.stringify(proof).length).toBeLessThan(2400);
          }
          return io.ask(prompt, context);
        },
      });
      expect(reads).toEqual([sample.case, verdict.case]);
    }
  });

  it("shares the review budget across matching findings without leaking them into the interview", () => {
    const { io } = fixture();
    const first = { case: "c-000005", title: "Check scope" };
    const last = { case: "c-000008", title: first.title };
    const notes = ["Check the CLI", "Check exit codes", "Check docs", "Measure both versions"];
    const findings = notes.map((note) => ({
      title: last.title,
      detail: note + "x".repeat(900) + " End.",
    }));
    const steps: string[] = [];
    analyze(retro, {
      ...io,
      query: () => [{ ...sample, findings: [first, ...notes.map(() => last)] }],
      data(id) {
        const base = { ...io.data(id), round: "f-000032" };
        return id === sample.case ? base : { ...base, outcome: sample.case, findings };
      },
      ask(prompt, context) {
        if ("response" in context) {
          steps.push("report");
          expect(record(context)["earlierFindings"]).toEqual([
            first,
            ...notes.map((note) => ({
              ...last,
              detail: note.padEnd(450, "x") + " [omitted] " + " End.".padStart(439, "x"),
            })),
          ]);
        } else {
          steps.push("question");
          expect(record(context)["earlierFindings"]).toBeUndefined();
        }
        return io.ask(prompt, context);
      },
    });
    expect(steps).toEqual(["question", "report"]);
  });

  it("contrasts earlier findings with the latest completed turn and recorded correction", () => {
    const { io, interviews } = fixture();
    const decision = {
      fact: "f-000040",
      role: "lead",
      decisions: [{ decision: "Accepted the corrected build", why: "Coverage restored" }],
    };
    const final = { seat: "s-000005", role: "builder", fact: "f-000038", result: "done" };
    const title = "Check both reads";
    const detail = "Read at creation and again after restart.";
    const result = analyze(retro, {
      ...io,
      query: ([view]) =>
        view === "improvement-history"
          ? [
              { project: "app", key: "already-fixed", reason: "Declined after verification" },
              { project: "other", key: "private-scope" },
            ]
          : [
              {
                ...sample,
                usd: 2.5,
                turns: [...sample.turns, final, { ...final, result: "limited", fact: "f-000039" }],
              },
            ],
      data: (id) => ({
        ...io.data(id),
        decisions: [decision],
        invariants: ["Preserve order"],
        outOfScope: ["No schema change", "No migration"],
        priorFindings: [
          {
            title,
            detail: detail + " See /home/.../file",
            evidence: [{ title: "private-reference" }],
          },
        ],
      }),
      ask(prompt, context) {
        expect(context).toMatchObject({
          outcomeElapsedMs: null,
          invariants: ["Preserve order"],
          recordedOutcomeUsd: 2.5,
          limits: ["No schema change", "No migration"],
          leadCorrectionRequests:
            "response" in context ? [{ title, detail: detail + " See [private path]" }] : undefined,
          decisions: [{ fact: decision.fact, choices: decision.decisions }],
          history: [{ key: "already-fixed", reason: "Declined after verification" }],
        });
        return io.ask(prompt, context);
      },
    });
    expect(interviews[0]?.[1]).toBe("f-000038");
    expect(result["summary"]).toContain("elapsed time unknown · USD 2.5 subtotal.");
    expect(result).toMatchObject({
      report: {
        evidence: [{ id: sample.case }, { id: decision.fact }, { id: "f-000038" }],
      },
    });
  });
  it("keeps a stop decision when an interview denies it and a reviewed submission changed no lines", () => {
    const { io } = fixture();
    const result = analyze(retro, {
      ...io,
      query: ([view]) =>
        view === "retro-window"
          ? [{ ...sample, consults: ["c-000020"], escalations: ["c-000021"] }]
          : [],
      data(id) {
        if (id === sample.case)
          return {
            ...io.data(id),
            round: "f-000046",
            resultKind: "built",
            totalChangedLines: 0,
            realStartCheck: { result: "Control missed at /home/.../input" },
          };
        return id === "c-000020"
          ? { project: "app", caseState: "answered", decisions: [batch("architect", "f-000040")] }
          : { project: "app", caseState: "closed", decisions: [] };
      },
      ask(prompt, context) {
        expect(context).toMatchObject({
          consultations: [{ state: "answered" }],
          reviewedBuild: "f-000046",
          submission: {
            kind: "built",
            totalChangedLines: 0,
            result: "Control missed at [private path]",
          },
        });
        return {
          ...io.ask(prompt, context),
          verification:
            "Control missed. c-000020 and c-000021 have no decisions. No original samples. Unverified: a check in /home/.../original-proof was dropped.",
        };
      },
    });
    expect(result).toMatchObject({
      interview: {
        verification:
          "Control missed. [See linked decisions.] No original samples. Unverified: a check in [private path] was dropped.",
      },
    });
    expect(result["summary"]).toContain(
      "Interview check · Control missed. [See linked decisions.] No original samples. Unverified: a check in [private path] was dropped.",
    );
    expect(JSON.stringify(result)).not.toContain("original-proof");
    expect(record(result["interview"])["evidence"]).toContainEqual({
      kind: "fact",
      id: "f-000040",
      title: "c-000020 · architect decision",
    });
    expect(JSON.stringify(result)).not.toContain("have no decisions");
  });
  it("checks attribution against scoped consult decisions in both stages", () => {
    const { io } = fixture();
    const requests: string[] = [];
    const consults = ["c-000020", "c-000021", "c-000022"];
    const result = analyze(retro, {
      ...io,
      query: ([view]) => (view === "retro-window" ? [{ ...sample, consults }] : []),
      data(id) {
        requests.push(id);
        if (id === sample.case) return io.data(id);
        if (id === "c-000021")
          return { project: "other", decisions: [batch("private-role", "f-000099")] };
        return {
          project: "app",
          ask: "f-000030",
          asker: "builder",
          questions: [{ prompt: "Keep /home/.../input local?", options: ["private-options"] }],
          decisions: [batch("architect", "f-000040"), batch("lead", "f-000041")],
        };
      },
      ask(prompt, context) {
        const text = JSON.stringify(context);
        if (prompt.includes("open question")) expect(text).not.toContain("Keep");
        else expect(text).toContain("Keep [private path] local?");
        expect(context).toMatchObject({
          consultations: [
            {
              id: "c-000022",
              decisions: [
                { role: "architect", fact: "f-000040" },
                { role: "lead", fact: "f-000041" },
              ],
            },
          ],
        });
        return io.ask(prompt, context);
      },
    });
    expect(record(result["report"])["evidence"]).toContainEqual(
      expect.objectContaining({ kind: "fact", id: "f-000030" }),
    );
    expect(requests).toEqual([sample.case, "c-000021", "c-000022"]);
    expect(result).toHaveProperty("report.basis", "interview");
    analyze(retro, {
      ...io,
      query: ([view]) =>
        view === "retro-window" ? [{ ...sample, consults: ["invalid", "c-000022"] }] : [],
      data(id) {
        if (id === sample.case) return io.data(id);
        throw new Error("private-reason");
      },
      ask(prompt, context) {
        expect(context).toMatchObject({ consultations: [{ id: "c-000022", decisions: [] }] });
        return io.ask(prompt, context);
      },
    });
  });
  it("finds the newest eligible delivery by trail order when timestamps tie", () => {
    const { io } = fixture();
    const run = (ends: (number | null)[]) =>
      analyze(retro, {
        ...io,
        query: ([view]) =>
          view === "improvement-history"
            ? ends.map((outcomeClosedSeq, i) => ({
                state: "observing",
                outcomeState: "closed",
                project: "app",
                improvement: "c-00001" + i,
                outcome: "c-00002" + i,
                outcomeClosedSeq,
              }))
            : [{ ...sample, at: 100, elapsedMs: 0, openedSeq: 8 }],
        closedAt: () => {
          throw new Error("Unnecessary lookup");
        },
        ask: (prompt, context) => ({ ...io.ask(prompt, context), observation: "One round" }),
      });
    expect(run([9, null, 8, 7, 6])).toMatchObject({
      observation: { improvement: "c-000013", sample: sample.case },
    });
    expect(run([null, 8, 9])).not.toHaveProperty("observation");
  });
  it("only observes a comparable later sample once and never lets the analyst choose its IDs", () => {
    const { io } = fixture();
    const pending = {
      state: "observing",
      outcomeState: "closed",
      project: "app",
      improvement: "c-000020",
      outcome: "c-000021",
      criterion: "one round",
    };
    const run = (
      end: number,
      observations: object[],
      observation: string | null | { notComparable: string },
    ) =>
      analyze(retro, {
        ...io,
        closedAt: () => end,
        query: ([view]) =>
          view === "improvement-history"
            ? [{ ...pending, observations }]
            : [{ ...sample, at: 100, elapsedMs: 20 }],
        ask: (prompt, context) => ({ ...io.ask(prompt, context), observation, sample: "wrong" }),
      });
    expect(run(79, [], "One round")).toMatchObject({
      observation: {
        improvement: pending.improvement,
        sample: sample.case,
        observation: "One round",
      },
    });
    expect(run(80, [], "Too early")).not.toHaveProperty("observation");
    expect(run(79, [{ sample: sample.case }], "Repeat")).not.toHaveProperty("observation");
    expect(run(79, [], null)).not.toHaveProperty("observation");
    const excluded = run(79, [], { notComparable: "No quantitative check in this delivery." });
    expect(excluded).not.toHaveProperty("observation");
    expect(excluded["summary"]).toContain("No quantitative check in this delivery.");
    expect(run(79, [], null)["summary"]).toContain("No reason supplied");
    expect(run(80, [], null)["summary"]).not.toContain("No reason supplied");
    expect(run(79, [{ sample: sample.case }], null)["summary"]).not.toContain("No reason supplied");
  });
  it("checks repo and revision before Garden, without interviewing anyone", () => {
    const { io, interviews } = fixture();
    expect(analyze(garden, io)).toEqual({ summary: "No further action" });
    expect(() => analyze({ ...garden, repo: "other" }, io)).toThrow("Wrong repository");
    expect(() => analyze(garden, { ...io, source: () => "" })).toThrow("No local revision");
    expect(interviews).toEqual([]);
  });
  it("keeps malformed results and unsupported evidence out of the trail", () => {
    const { io } = fixture();
    expect(() => analyze(retro, { ...io, query: () => [] })).toThrow("No eligible visible outcome");
    expect(() =>
      analyze(garden, { ...io, ask: () => ({ summary: "Ready", proposal: { _tag: "Accept" } }) }),
    ).toThrow("Missing");
  });
});
