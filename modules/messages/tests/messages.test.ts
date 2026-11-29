import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { role } from "telar/spec";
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

describe("Message guides, acknowledgements, and pilot templates", () => {
  const SamplePayload = Schema.Struct({
    title: Schema.NonEmptyString,
    count: Schema.Int,
    urgent: Schema.Boolean,
    meta: Schema.Struct({ b: Schema.NonEmptyString, a: Schema.NonEmptyString }),
  });

  it("parses logic-less templates without exposing a local Brief JSON renderer", () => {
    expect("canonicalJcs" in m).toBe(false);
    expect(canonicalJcs({ b: 1, a: -0 })).toBe('{"a":0,"b":1}');
    expect(() => canonicalJcs(new Date(0))).toThrow(CanonicalJsonError);

    const tpl = m.parseLogicLessTemplate(
      "{{title}} (#{{count}}, urgent={{urgent}}) {{meta}}",
      SamplePayload,
    );
    expect(tpl.raw).toBe("{{title}} (#{{count}}, urgent={{urgent}}) {{meta}}");
    expect(tpl.placeholders).toEqual(["title", "count", "urgent", "meta"]);
    expect("render" in tpl).toBe(false);

    expect(m.AskBriefMessageKind.name).toBe("ask-brief");
    expect(m.AskBriefMessageKind.template.template).toBe("{{brief}}");
    expect(m.AskBriefMessageKind.template.holes.map((hole) => hole.name)).toEqual(["brief"]);
    expect("render" in m.AskBriefMessageKind.template).toBe(false);
    expect(m.AskBriefMessageKind.payload.fields.brief).toBe(
      m.AskBriefMessageKind.template.holes[0],
    );
    expect(m.AskBriefMessageKind.ack).toEqual({
      kind: "read",
      within: 4 * m.HOUR_MS,
      onMiss: m.defaultMissPolicy(role("chief-of-staff", { view: "all" })),
    });
    expect(m.BriefReturnedMessageKind.ack).toEqual({
      kind: "answer",
      shape: "ack",
      within: m.HOUR_MS,
      onMiss: m.defaultMissPolicy(role("chief-of-staff", { view: "all" })),
    });
    expect(Object.keys(m).filter((k) => k.toLowerCase().includes("render"))).toEqual([]);
  });

  it("decodes the missed-ack answer", () => {
    const decodeHandled = Schema.decodeUnknownResult(m.MissedAckAnswerSchema);
    expect(
      Result.isSuccess(
        decodeHandled(
          { _tag: "Handled", note: "Followed up directly with the recipient" },
          { onExcessProperty: "error" },
        ),
      ),
    ).toBe(true);
    for (const bad of [
      { _tag: "Handled", note: "" },
      { _tag: "Handled", note: "x".repeat(2001) },
      { _tag: "Handled", note: "ok", extra: 1 },
    ]) {
      expect(Result.isFailure(decodeHandled(bad, { onExcessProperty: "error" }))).toBe(true);
    }
  });

  it("caps a finding's detail at 4,000 scalars", () => {
    const decodeFinding = Schema.decodeUnknownResult(m.FindingSchema);
    const finding = { title: "Replay", evidence: [] };
    expect(Result.isSuccess(decodeFinding({ ...finding, detail: "🙂".repeat(4000) }))).toBe(true);
    expect(Result.isFailure(decodeFinding({ ...finding, detail: "🙂".repeat(4001) }))).toBe(true);
  });

  it("rejects empty templates, undeclared fields, logic tags, and unclosed braces", () => {
    for (const bad of [
      "",
      "Hello {{missing}}",
      "{{#if title}}yes{{/if}}",
      "{{^urgent}}no{{/urgent}}",
      "{{>partial}}",
      "Unclosed {{title",
      "Stray title}}",
      "Space {{ title }}",
      "Empty {{}}",
      "Nested {{{title}}}",
    ]) {
      expect(() => m.parseLogicLessTemplate(bad, SamplePayload), bad).toThrow(m.TemplateError);
    }
  });
});
