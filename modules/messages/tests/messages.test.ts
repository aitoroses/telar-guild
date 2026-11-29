import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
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

describe("StdTypedRef, StdBrief, BoundResolution, and NoAck", () => {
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
    expect(
      Schema.decodeUnknownSync(m.NoAckSchema)(m.NO_ACK, { onExcessProperty: "error" }),
    ).toEqual({ kind: "none" });
    expect(() =>
      Schema.decodeUnknownSync(m.NoAckSchema)(
        { kind: "none", extra: true },
        { onExcessProperty: "error" },
      ),
    ).toThrow();
    expect(m.BRIEF_VALIDATOR_ID).toBe("telar.std/brief/2");
    expect(m.PROSE_VALIDATOR_ID).toBe("telar.std/prose/1");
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

describe("canonicalJcs, parseLogicLessTemplate, and defineMessageKind", () => {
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
    expect(m.AskBriefMessageKind.template.raw).toBe("{{brief}}");
    expect(m.AskBriefMessageKind.template.placeholders).toEqual(["brief"]);
    expect("render" in m.AskBriefMessageKind.template).toBe(false);
    expect(m.AskBriefMessageKind.payloadSchema).toBe(m.AskBriefPayloadSchema);
    expect(m.AskBriefMessageKind.ack).toEqual({
      kind: "read",
      within: 4 * m.HOUR_MS,
      onMiss: m.defaultMissPolicy("chief-of-staff"),
    });
    expect(m.BriefReturnedMessageKind.ack).toEqual({
      kind: "answer",
      shape: "ack",
      within: m.HOUR_MS,
      onMiss: m.defaultMissPolicy("chief-of-staff"),
    });
    expect(Object.keys(m).filter((k) => k.toLowerCase().includes("render"))).toEqual([]);
  });

  it("enforces DurationMs, non-empty MissPolicy, required AckDecl, and MissedAckAnswer", () => {
    expect(m.durationMs(1)).toBe(1);
    expect(m.durationMs(m.HOUR_MS)).toBe(3_600_000);
    for (const bad of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => m.durationMs(bad), String(bad)).toThrow();
    }
    expect(m.schemaRef("custom-ack")).toBe("custom-ack");
    expect(() => m.schemaRef("Bad_Ref")).toThrow();

    const custom = m.defineMessageKind({
      name: "custom-ping",
      payloadSchema: SamplePayload,
      template: "{{title}}",
      ack: {
        kind: "answer",
        shape: m.schemaRef("custom-ack"),
        within: m.durationMs(5_000),
        onMiss: [
          { _tag: "Redeliver" },
          {
            _tag: "Open",
            protocol: "missed-ack",
            forRole: "lead",
            dataMap: {
              message: { $message: "id" },
              case: { $message: "case" },
              severity: { $literal: "high" },
            },
          },
        ],
      },
    });
    expect(custom.ack.kind).toBe("answer");

    // @ts-expect-error within requires branded DurationMs, not a plain number like 0
    const badWithin: m.AckDecl = { kind: "read", within: 0, onMiss: [{ _tag: "Redeliver" }] };
    // @ts-expect-error MissPolicy requires at least one action
    const emptyPolicy: m.AckDecl = { kind: "read", within: m.durationMs(1000), onMiss: [] };
    expect([badWithin.kind, emptyPolicy.kind]).toEqual(["read", "read"]);
    expect(() =>
      m.defineMessageKind({
        name: "bad-within",
        payloadSchema: SamplePayload,
        template: "{{title}}",
        ack: badWithin,
      }),
    ).toThrow(m.TemplateError);
    expect(() =>
      m.defineMessageKind({
        name: "bad-policy",
        payloadSchema: SamplePayload,
        template: "{{title}}",
        ack: emptyPolicy,
      }),
    ).toThrow(m.TemplateError);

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

  it("rejects empty templates, undeclared fields, logic tags, unclosed braces, and invalid names", () => {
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
    expect(() =>
      m.defineMessageKind({
        name: "Bad_Name",
        payloadSchema: SamplePayload,
        template: "{{title}}",
        ack: m.NO_ACK,
      }),
    ).toThrow(m.TemplateError);
  });
});
