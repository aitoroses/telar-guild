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

  it("validates Brief phone-sized limits, non-empty options, closed keys, and PersonText", () => {
    expect(Result.isSuccess(m.decodeStdBrief(VALID_BRIEF))).toBe(true);
    const badBriefs: readonly unknown[] = [
      { ...VALID_BRIEF, headline: "a".repeat(81) },
      { ...VALID_BRIEF, context: "a".repeat(601) },
      { ...VALID_BRIEF, ask: "a".repeat(141) },
      {
        ...VALID_BRIEF,
        options: [{ id: "drop", label: "a".repeat(41), consequence: "ok" }],
      },
      {
        ...VALID_BRIEF,
        options: [{ id: "drop", label: "ok", consequence: "a".repeat(201) }],
      },
      { ...VALID_BRIEF, recommendation: { optionId: "drop", reason: "a".repeat(201) } },
      { ...VALID_BRIEF, options: [] },
      { ...VALID_BRIEF, extra: true },
    ];
    for (const bad of badBriefs) expect(Result.isFailure(m.decodeStdBrief(bad))).toBe(true);

    const shortProse = m.personText(20, "Short note");
    const decodeProse = Schema.decodeUnknownResult(shortProse);
    expect(Result.isSuccess(decodeProse("Clean prose"))).toBe(true);
    expect(Result.isFailure(decodeProse(""))).toBe(true);
    expect(Result.isFailure(decodeProse("a".repeat(21)))).toBe(true);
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

  it("renders strings verbatim, booleans/numbers as JSON, and objects via shared RFC 8785 JCS", () => {
    expect("canonicalJcs" in m).toBe(false);
    expect(canonicalJcs({ b: 1, a: -0 })).toBe('{"a":0,"b":1}');
    expect(() => canonicalJcs(new Date(0))).toThrow(CanonicalJsonError);

    const tpl = m.parseLogicLessTemplate(
      "{{title}} (#{{count}}, urgent={{urgent}}) {{meta}}",
      SamplePayload,
    );
    expect(tpl.placeholders).toEqual(["title", "count", "urgent", "meta"]);
    expect(
      tpl.render({ title: "Ship v2", count: 3, urgent: true, meta: { b: "two", a: "one" } }),
    ).toBe('Ship v2 (#3, urgent=true) {"a":"one","b":"two"}');

    const rawTpl = m.parseLogicLessTemplate(
      "Raw: {{value}}",
      Schema.Struct({ value: Schema.Unknown }),
    );
    expect(() => rawTpl.render({ value: new Date(0) })).toThrow(m.TemplateError);

    const brief = Schema.decodeUnknownSync(m.BriefSchema)(VALID_BRIEF, {
      onExcessProperty: "error",
    });
    const rendered = m.AskBriefMessageKind.template.render({ brief });
    expect(rendered.startsWith("{")).toBe(true);
    expect(rendered).toContain('"ask":"Approve dropping v1 now or keep a 30-day shim?"');
    expect(m.AskBriefMessageKind.name).toBe("ask-brief");
    expect(m.AskBriefMessageKind.template.raw).toBe("{{brief}}");
    expect(m.AskBriefMessageKind.payloadSchema).toBe(m.AskBriefPayloadSchema);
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
