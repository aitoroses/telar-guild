import { describe, expect, it } from "vitest";
import { analyze, type InvestigationIO } from "../scripts/investigation-analysis.ts";

const retro = { ref: "team:s-000003:c-000009:retro", project: "app", interviews: true };
const garden = { ...retro, ref: "team:s-000003:c-000010:gardener", repo: "api" };
const sample = {
  protocol: "outcome",
  case: "c-000004",
  repo: "api",
  title: "Correct fixture",
  state: "closed",
  turns: [
    {
      seat: "s-000002",
      role: "builder",
      fact: "f-000032",
      result: "done",
      session: "private-history",
      profile: "private-profile",
    },
  ],
};
function fixture() {
  const interviews: string[][] = [];
  const io: InvestigationIO = {
    query: () => [sample],
    data: () => ({ project: "app", repo: "api", head: "revision", doneWhen: "Fixture passes" }),
    source: () => "One command runs the checks",
    ask: (prompt, context) => {
      expect(JSON.stringify(context)).not.toContain("private-");
      return prompt.includes("open question")
        ? { question: "What told you it was ready?" }
        : {
            summary: "No further action",
            proposal: null,
            environment: "Working",
            assignment: "Clear",
            project: "One check",
            recollection: "Ran check",
            verification: "Evidence agrees",
          };
    },
    interview: (...args) => {
      interviews.push(args);
      return "Sensitive raw answer";
    },
  };
  return { io, interviews };
}
describe("investigation evidence", () => {
  it("contrasts earlier findings with the latest completed turn and recorded correction", () => {
    const { io, interviews } = fixture();
    const decision = {
      fact: "f-000040",
      role: "lead",
      decisions: [{ decision: "Accepted the corrected build", why: "Coverage restored" }],
    };
    const final = { seat: "s-000005", role: "builder", fact: "f-000038", result: "done" };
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
                turns: [...sample.turns, final, { ...final, result: "limited", fact: "f-000039" }],
              },
            ],
      data: (id) => ({ ...io.data(id), decisions: [decision] }),
      ask(prompt, context) {
        expect(context).toMatchObject({
          decisions: [{ fact: decision.fact, choices: decision.decisions }],
          history: [{ key: "already-fixed", reason: "Declined after verification" }],
        });
        return io.ask(prompt, context);
      },
    });
    expect(interviews[0]?.[1]).toBe("f-000038");
    expect(result).toMatchObject({
      report: {
        evidence: [{ id: sample.case }, { id: decision.fact }, { id: "f-000038" }],
      },
    });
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
    const run = (end: number, observations: object[], observation: string | null) =>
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
  });
  it("selects the recorded participant and retains a summary, never the source reply", () => {
    const { io, interviews } = fixture();
    const result = analyze(retro, io);
    expect(interviews).toEqual([["s-000002", "f-000032", "What told you it was ready?"]]);
    expect(result).toMatchObject({
      report: { basis: "interview" },
      interview: { verification: "Evidence agrees" },
    });
    expect(JSON.stringify(result)).not.toContain("Sensitive raw answer");
  });
  it("keeps denied interviews as evidence gaps and honors the project opt-out", () => {
    const { io, interviews } = fixture();
    expect(analyze({ ...retro, interviews: false }, io)).toMatchObject({
      report: { basis: "records" },
    });
    expect(interviews).toEqual([]);
    expect(analyze(retro, { ...io, interview: () => undefined })).toMatchObject({
      report: { basis: "partial" },
    });
    expect(() => analyze({ ...retro, targetWork: "f-000097" }, io)).toThrow("Wrong work");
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
    expect(() => analyze(retro, { ...io, query: () => [] })).toThrow("No eligible outcome");
    expect(() =>
      analyze(garden, { ...io, ask: () => ({ summary: "Ready", proposal: { _tag: "Accept" } }) }),
    ).toThrow("Missing");
  });
});
