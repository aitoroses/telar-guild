import * as Schema from "effect/Schema";
import { role } from "telar/spec";
import { HOUR_MS, defaultMissPolicy, missedAckAnswer } from "telar/std";
import { describe, expect, it } from "vitest";
import * as m from "../index.ts";

describe("StdTypedRef and operationClass", () => {
  it("constructs typed refs and rejects empty fields", () => {
    expect(m.caseRef("c-000001", "Conversation 1")).toEqual({
      kind: "case",
      id: "c-000001",
      title: "Conversation 1",
    });
    expect(m.projectRef("beta", "Beta project")).toEqual({
      kind: "project",
      id: "beta",
      title: "Beta project",
    });
    expect(m.repoRef("api", "API service")).toEqual({
      kind: "repo",
      id: "api",
      title: "API service",
    });
    expect(
      Schema.decodeUnknownSync(m.StdTypedRefSchema)({ kind: "pr", id: "42", title: "Drop v1" }),
    ).toEqual({ kind: "pr", id: "42", title: "Drop v1" });
    expect(() => m.caseRef("", "Missing id")).toThrow();
    expect(() => m.projectRef("beta", "")).toThrow();
  });

  it("derives exact DecisionClass for every admitted PendingOperation", () => {
    const ops: readonly (readonly [m.PendingOperation, string])[] = [
      [{ _tag: "SetPriority", project: "alpha", level: "high" }, "decide-as-user"],
      [{ _tag: "ScheduleWindow", project: "alpha", window: "now" }, "decide-as-user"],
      [{ _tag: "AcceptScope", project: "beta", scopeId: "v2" }, "decide-as-user"],
      [{ _tag: "ApproveSpend", budgetRef: "q4", maxUsd: 500 }, "money"],
      [{ _tag: "GrantCredential", secretRef: "env:K", target: "ci" }, "credentials"],
      [{ _tag: "SendExternalMessage", recipientRef: "ext:1", channel: "email" }, "people"],
      [{ _tag: "RemoveContract", contractRef: "ctr-9" }, "irreversible"],
    ];
    for (const [op, expected] of ops) {
      expect(m.operationClass(op)).toBe(expected);
    }
  });
});

describe("Message guides and acknowledgements", () => {
  it("authors guild messages on telar/std without exposing a local Brief JSON renderer", () => {
    expect("canonicalJcs" in m).toBe(false);

    expect(m.AskBriefMessageKind.name).toBe("ask-brief");
    expect(m.AskBriefMessageKind.template.template).toBe("{{brief}}");
    expect(m.AskBriefMessageKind.template.holes.map((hole) => hole.name)).toEqual(["brief"]);
    expect("render" in m.AskBriefMessageKind.template).toBe(false);
    expect(m.AskBriefMessageKind.payload.fields.brief).toBe(
      m.AskBriefMessageKind.template.holes[0],
    );
    expect(m.AskBriefMessageKind.ack).toEqual({
      kind: "read",
      within: 4 * HOUR_MS,
      onMiss: defaultMissPolicy(m.MISSED_ACK, role("chief-of-staff", { view: "all" })),
    });
    expect(m.BriefReturnedMessageKind.ack).toEqual({
      kind: "answer",
      shape: "ack",
      within: HOUR_MS,
      onMiss: defaultMissPolicy(m.MISSED_ACK, role("chief-of-staff", { view: "all" })),
    });
    expect(m.WordMessageKind.name).toBe("word");
    expect(m.WordMessageKind.template.template).toBe("{{brief}}");
    expect(m.WordMessageKind.payload.fields.brief).toBe(m.WordMessageKind.template.holes[0]);
    expect(m.WordMessageKind.ack).toEqual({ kind: "none" });
    expect(m.missedAckAnswer).toBe(missedAckAnswer);
    expect(Object.keys(m).filter((k) => k.toLowerCase().includes("render"))).toEqual([]);
  });
});
