import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { role } from "telar/spec";
import { HOUR_MS, defaultMissPolicy, missedAckAnswer } from "telar/std";
import { describe, expect, it } from "vitest";
import { CanonicalJsonError, canonicalJcs } from "../../primitives/index.ts";
import * as m from "../index.ts";

const VALID_BRIEF: m.StdBrief = {
  headline: "Drop v1 API now",
  context: "Traffic is down to zero",
  ask: "Approve dropping v1 now or keep a 30-day shim?",
  options: [
    { id: m.optionId("drop"), label: "Drop now", consequence: "Removes v1 immediately" },
    { id: m.optionId("shim"), label: "Keep 30d shim", consequence: "Delays cleanup by 30 days" },
  ],
  recommendation: { optionId: m.optionId("drop"), reason: "No remaining callers" },
  evidence: [m.repoRef("api", "API service")],
  urgency: "normal",
};

describe("StdTypedRef, StdBrief, and BoundResolution", () => {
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

  it("validates Brief phone-sized scalar limits, non-empty options, closed keys, and capped text", () => {
    expect(Result.isSuccess(m.decodeStdBrief(VALID_BRIEF))).toBe(true);
    expect(Result.isSuccess(m.decodeStdBrief({ ...VALID_BRIEF, headline: "🙂".repeat(41) }))).toBe(
      true,
    );
    expect(Result.isSuccess(m.decodeStdBrief({ ...VALID_BRIEF, headline: "🙂".repeat(80) }))).toBe(
      true,
    );
    const badBriefs: readonly unknown[] = [
      { ...VALID_BRIEF, headline: "a".repeat(81) },
      { ...VALID_BRIEF, headline: "🙂".repeat(81) },
      { ...VALID_BRIEF, headline: "bad\uD800surrogate" },
      { ...VALID_BRIEF, context: "a".repeat(601) },
      { ...VALID_BRIEF, ask: "a".repeat(141) },
      { ...VALID_BRIEF, options: [{ id: "drop", label: "a".repeat(41), consequence: "ok" }] },
      { ...VALID_BRIEF, options: [{ id: "drop", label: "ok", consequence: "a".repeat(201) }] },
      { ...VALID_BRIEF, recommendation: { optionId: "drop", reason: "a".repeat(201) } },
      { ...VALID_BRIEF, options: [] },
      { ...VALID_BRIEF, extra: true },
    ];
    for (const bad of badBriefs) expect(Result.isFailure(m.decodeStdBrief(bad))).toBe(true);
    const decodeProse = Schema.decodeUnknownResult(m.engineeringText(80, "Short note"));
    for (const ok of ["Clean prose", "🙂".repeat(41), "🙂".repeat(80)]) {
      expect(Result.isSuccess(decodeProse(ok))).toBe(true);
    }
    for (const bad of ["", "🙂".repeat(81), "\uD800"]) {
      expect(Result.isFailure(decodeProse(bad))).toBe(true);
    }
  });

  it("validates BoundResolution variants and rejects malformed payloads", () => {
    const decodeBound = Schema.decodeUnknownResult(m.BoundResolutionSchema);
    for (const ok of [
      { _tag: "Hold", rationale: "still converging" },
      { _tag: "Abort", reason: "stale" },
    ]) {
      expect(Result.isSuccess(decodeBound(ok, { onExcessProperty: "error" }))).toBe(true);
    }
    for (const bad of [
      { _tag: "Hold", rationale: "" },
      { _tag: "Abort", reason: "stale", extra: 1 },
    ]) {
      expect(Result.isFailure(decodeBound(bad, { onExcessProperty: "error" }))).toBe(true);
    }
  });

  it("derives exact DecisionClass for every admitted PendingOperation and rejects extra fields on ResolveDecision", () => {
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
      const decoded = Schema.decodeUnknownSync(m.PendingOperationSchema)(op, {
        onExcessProperty: "error",
      });
      expect(m.operationClass(decoded)).toBe(expected);
    }
    const decodeWait = Schema.decodeUnknownResult(m.WaitingOnYouAnswerSchema);
    expect(
      Result.isFailure(
        decodeWait(
          { _tag: "ResolveDecision", outcome: "approve", rationale: "ok", class: "decide-as-user" },
          { onExcessProperty: "error" },
        ),
      ),
    ).toBe(true);
  });
});

describe("Message guides and acknowledgements", () => {
  it("authors guild messages on telar/std without exposing a local Brief JSON renderer", () => {
    expect("canonicalJcs" in m).toBe(false);
    expect(canonicalJcs({ b: 1, a: -0 })).toBe('{"a":0,"b":1}');
    expect(() => canonicalJcs(new Date(0))).toThrow(CanonicalJsonError);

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
    expect(m.missedAckAnswer).toBe(missedAckAnswer);
    expect(Object.keys(m).filter((k) => k.toLowerCase().includes("render"))).toEqual([]);
  });

  it("caps a finding's detail at 4,000 scalars", () => {
    const decodeFinding = Schema.decodeUnknownResult(m.FindingSchema);
    const finding = { title: "Replay", evidence: [] };
    expect(Result.isSuccess(decodeFinding({ ...finding, detail: "🙂".repeat(4000) }))).toBe(true);
    expect(Result.isFailure(decodeFinding({ ...finding, detail: "🙂".repeat(4001) }))).toBe(true);
  });
});
