import { describe, expect, it } from "vitest";
import type { UpcastFact, UpcastInput } from "telar/spec";
import {
  GUILD_UPCASTERS,
  consultUpcaster,
  conversationUpcaster,
  escalationUpcaster,
  outcomeUpcaster,
} from "../index.ts";

// Facts shaped like the two cases the live trail kept pinned: c-000502, an outcome whose last
// builder result was AlreadyMet, and c-000126, a conversation with one old decision row.

const input = (
  protocol: string,
  data: Record<string, unknown>,
  facts: UpcastFact[],
): UpcastInput => ({
  case: "c-000502",
  protocol,
  state: "merge-requested",
  from: "old",
  to: "new",
  data,
  facts,
});

const answer = (id: string, batch: string, role: string, payload: unknown): UpcastFact => ({
  id,
  batch,
  kind: "answer-recorded",
  payload: { case_id: "c-000502", seat_id: "s-000009", role, shape: "x", payload },
});

const appendDecision = (id: string, batch: string, value: unknown): UpcastFact => ({
  id,
  batch,
  kind: "case-data-recorded",
  payload: { case_id: "c-000126", field: "decisions", mode: "append", value },
});

describe("guild/upcaster/outcome/1", () => {
  const data = { project: "telar-guild", head: "abc", round: "f-018000" };

  it("fills awaits and takes resultKind from the last builder result, keeping every other key", () => {
    const facts = [
      answer("f-017900", "b-1", "builder", { _tag: "Built", head: "old" }),
      answer("f-018000", "b-2", "lead", { _tag: "Reopen" }),
      answer("f-018116", "b-3", "builder", { _tag: "AlreadyMet", head: "abc" }),
      answer("f-018200", "b-4", "lead", { _tag: "Merge" }),
    ];
    expect(outcomeUpcaster.upcast(input("outcome", data, facts)).data).toEqual({
      ...data,
      awaits: [],
      resultKind: "already-met",
    });
  });

  it("reads built when the last result is Built or no result exists", () => {
    const built = [
      answer("f-1", "b-1", "builder", { _tag: "AlreadyMet" }),
      answer("f-2", "b-2", "builder", { _tag: "Built" }),
    ];
    expect(outcomeUpcaster.upcast(input("outcome", data, built)).data["resultKind"]).toBe("built");
    expect(outcomeUpcaster.upcast(input("outcome", data, [])).data["resultKind"]).toBe("built");
  });

  it("leaves awaits and resultKind alone when the case already has them", () => {
    const current = { ...data, awaits: ["c-1"], resultKind: "built" };
    const facts = [answer("f-1", "b-1", "builder", { _tag: "AlreadyMet" })];
    expect(outcomeUpcaster.upcast(input("outcome", current, facts)).data).toEqual(current);
  });
});

describe("guild/upcaster/conversation/1", () => {
  const operation = { _tag: "ApproveSpend", amount: 10 };
  const oldRow = { operation, outcome: "approve", rationale: "Within budget", class: "money" };
  const typedRow = {
    fact: "f-000900",
    role: "chief-of-staff",
    decisions: [{ decision: "Keep it", why: "Because", evidence: [] }],
  };

  it("maps an old row to the answer in its batch, keeping who decided and which answer", () => {
    const facts = [
      answer("f-011379", "b-004467", "user", { _tag: "ResolveDecision", outcome: "approve" }),
      appendDecision("f-011382", "b-004467", {
        class: "money",
        rationale: "Within budget",
        outcome: "approve",
        operation,
      }),
      answer("f-011500", "b-004500", "chief-of-staff", { _tag: "Note" }),
    ];
    const data = { title: "Spend", decisions: [oldRow, typedRow] };
    expect(conversationUpcaster.upcast(input("conversation", data, facts)).data).toEqual({
      title: "Spend",
      decisions: [
        {
          fact: "f-011379",
          role: "user",
          decisions: [{ decision: "approve ApproveSpend", why: "Within budget", evidence: [] }],
          operation,
          outcome: "approve",
          class: "money",
        },
        typedRow,
      ],
    });
  });

  it("refuses an old row with no matching decisions append", () => {
    const facts = [
      answer("f-011379", "b-004467", "user", { _tag: "ResolveDecision" }),
      appendDecision("f-011382", "b-004467", { ...oldRow, rationale: "Something else" }),
    ];
    const data = { decisions: [oldRow] };
    expect(() => conversationUpcaster.upcast(input("conversation", data, facts))).toThrow(
      expect.objectContaining({ name: "UpcasterError", code: "UNMAPPED_DECISION" }),
    );
  });

  it("refuses an old row whose append batch records no answer", () => {
    const facts = [appendDecision("f-011382", "b-004467", oldRow)];
    expect(() =>
      conversationUpcaster.upcast(input("conversation", { decisions: [oldRow] }, facts)),
    ).toThrow(expect.objectContaining({ code: "UNMAPPED_DECISION" }));
  });
});

describe("guild/upcaster/escalation/1", () => {
  const operation = { _tag: "SetPriority", project: "beta", level: "high" };
  const oldRow = {
    operation,
    outcome: "approve",
    rationale: "Reliability first",
    class: "decide-as-user",
  };
  const baseData = {
    area: "telar",
    project: "beta",
    kind: "subject",
    title: "Need user call",
    doneWhen: "Decided",
    notes: ["Opened"],
    decisions: [],
  };

  it("fills missing awaits with [] while keeping every other key unchanged", () => {
    expect(escalationUpcaster.upcast(input("escalation", baseData, [])).data).toEqual({
      ...baseData,
      awaits: [],
    });
  });

  it("leaves existing awaits alone when already present", () => {
    const current = { ...baseData, awaits: ["c-000010"] };
    expect(escalationUpcaster.upcast(input("escalation", current, [])).data).toEqual(current);
  });

  it("maps legacy untyped decision rows and fills awaits together", () => {
    const facts = [
      answer("f-000101", "b-000050", "user", { _tag: "DecideNonReserved", outcome: "approve" }),
      appendDecision("f-000102", "b-000050", oldRow),
    ];
    const data = { ...baseData, decisions: [oldRow] };
    expect(escalationUpcaster.upcast(input("escalation", data, facts)).data).toEqual({
      ...baseData,
      awaits: [],
      decisions: [
        {
          fact: "f-000101",
          role: "user",
          decisions: [{ decision: "approve SetPriority", why: "Reliability first", evidence: [] }],
          operation,
          outcome: "approve",
          class: "decide-as-user",
        },
      ],
    });
  });

  it("refuses an old decision row with no matching append", () => {
    const data = { ...baseData, decisions: [oldRow] };
    expect(() => escalationUpcaster.upcast(input("escalation", data, []))).toThrow(
      expect.objectContaining({ name: "UpcasterError", code: "UNMAPPED_DECISION" }),
    );
  });
});

describe("guild/upcaster/consult/1", () => {
  const baseData = {
    project: "beta",
    asker: "builder",
    owner: "architect",
    ask: "f-000050",
    questions: [{ id: "q1", prompt: "Which?", options: [], multiSelect: false }],
    answers: [],
    decisions: [],
  };

  it("fills missing awaits with [] while keeping every other key unchanged", () => {
    expect(consultUpcaster.upcast(input("consult", baseData, [])).data).toEqual({
      ...baseData,
      awaits: [],
    });
  });

  it("leaves existing awaits alone when already present", () => {
    const current = { ...baseData, awaits: ["c-000099"] };
    expect(consultUpcaster.upcast(input("consult", current, [])).data).toEqual(current);
  });
});

describe("GUILD_UPCASTERS", () => {
  it("lists all four guild upcasters", () => {
    expect(GUILD_UPCASTERS.map((u) => u.id)).toEqual([
      outcomeUpcaster.id,
      conversationUpcaster.id,
      escalationUpcaster.id,
      consultUpcaster.id,
    ]);
  });
});
