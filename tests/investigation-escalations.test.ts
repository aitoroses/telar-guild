import { describe, expect, it } from "vitest";
import { analyze, record } from "../scripts/investigation-analysis.ts";
import { fixture, retro, sample } from "./investigation-fixtures.ts";

describe("Retro escalation evidence", () => {
  it("distinguishes a cancelled conversation from a missing reply in both steps", () => {
    const { io } = fixture();
    const id = "c-000020";
    const missing = "c-000021";
    const row = {
      ...sample,
      escalations: [id, missing],
      escalationClosures: [{ case: id, fact: "f-000040", reason: "Not a reply" }],
    };
    const steps: boolean[] = [];
    const result = analyze(retro, {
      ...io,
      query: ([view]) => (view === "retro-window" ? [row] : []),
      data(key) {
        if (key === sample.case) return io.data(key);
        if (key === missing) throw new Error("unavailable");
        return {
          project: "app",
          caseState: "talking",
          casePhase: "cancelled",
          escalationQuestion: "How should we proceed?",
        };
      },
      ask(prompt, context) {
        steps.push("response" in context);
        expect(context).toMatchObject({
          escalations: [
            { id, state: "cancelled" },
            { id: missing, state: "unknown" },
          ],
        });
        if ("response" in context) {
          expect(context).toHaveProperty("escalations.0.question", "How should we proceed?");
          expect(context).toHaveProperty("escalations.0.decisions", []);
        }
        expect(JSON.stringify(context)).not.toContain("Not a reply");
        return io.ask(prompt, context);
      },
    });
    expect(steps).toEqual([false, true]);
    expect(JSON.stringify(result)).not.toContain("f-000040");
  });
  it("keeps the lead's written options when only records are available", () => {
    const { io, interviews } = fixture();
    const lead = { ...sample.turns[0], role: "lead" };
    const task = { ...retro, mode: "retro", targetOutcome: sample.case, targetWork: lead.fact };
    const row = { ...sample, turns: [lead], escalations: ["c-000020"] };
    const question =
      "Evidence: " + "x".repeat(2200) + " Recommend stopping. Alternative: continue.";
    const result = analyze(task, {
      ...io,
      query: ([name]) => (name === "retro-window" ? [row] : []),
      data: (id) =>
        id === sample.case ? io.data(id) : { project: "app", escalationQuestion: question },
      ask(prompt, context) {
        expect(context).toMatchObject({ basis: "records", escalations: [{ question }] });
        expect(record(context)["response"]).toContain("role");
        return io.ask(prompt, context);
      },
    });
    expect(interviews).toEqual([]);
    expect(result["summary"]).toContain("role");
    expect(result).toHaveProperty("report.basis", "records");
  });
  it("cites an escalation closure separately from decisions in both analysis steps", () => {
    const { io } = fixture();
    const requests: string[] = [];
    const escalations = ["c-000020", "c-000021", "c-000022"];
    const escalationClosures = [
      { case: "c-000021", fact: "f-000040", reason: "private-message" },
      { case: "c-000022", fact: "f-000041", reason: "Stop. No /home/.../plan available." },
    ];
    const result = analyze(retro, {
      ...io,
      query: ([view]) =>
        view === "retro-window" ? [{ ...sample, escalations, escalationClosures }] : [],
      data(id) {
        requests.push(id);
        if (id === sample.case)
          return { ...io.data(id), approvalTerms: "Use /home/.../input before starting" };
        if (id === "c-000021") return { project: "other", escalationQuestion: "private-message" };
        return {
          project: "app",
          escalationQuestion: "Can /home/.../out " + "x".repeat(2400) + " count as assigned?",
          caseState: "closed",
          notes: ["private-thread"],
          decisions: [],
        };
      },
      ask(prompt, context) {
        expect(context).toHaveProperty("approvalTerms", "Use [private path] before starting");
        const link = { id: "c-000022", state: "closed", closure: { fact: "f-000041" } };
        if ("response" in context) {
          const closure = { ...link.closure, reason: "Stop. No [private path] available." };
          expect(context).toMatchObject({ escalations: [{ ...link, closure, decisions: [] }] });
          expect(context).toHaveProperty("escalations.0.question.length", 1200);
          expect(context).toHaveProperty(
            "escalations.0.question",
            expect.stringMatching(/^Can \[private path\] x+ \[omitted\] x+ count as assigned\?$/u),
          );
        } else {
          expect(context).toMatchObject({ escalations: [link] });
          expect(JSON.stringify(context)).not.toMatch(/assigned|available/u);
        }
        return io.ask(prompt, context);
      },
    });
    expect(requests).toEqual([sample.case, "c-000021", "c-000022"]);
    expect(record(result["report"])["evidence"]).toContainEqual(
      expect.objectContaining({ kind: "fact", id: "f-000041" }),
    );
  });
});
