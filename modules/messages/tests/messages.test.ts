import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  AskBriefMessageKind,
  AskBriefPayloadSchema,
  BRIEF_VALIDATOR_ID,
  BoundResolutionSchema,
  CanonicalJsonError,
  NO_ACK,
  NoAckSchema,
  PendingOperationSchema,
  StdBriefSchema,
  StdTypedRefSchema,
  TemplateError,
  WaitingOnYouAnswerSchema,
  canonicalJcs,
  caseRef,
  decodeStdBrief,
  defineMessageKind,
  operationClass,
  parseLogicLessTemplate,
  projectRef,
  repoRef,
  type PendingOperation,
  type StdBrief,
} from "../index.ts";

const VALID_BRIEF: StdBrief = {
  headline: "Drop v1 API now",
  context: "Traffic is down to zero",
  ask: "Approve dropping v1 now or keep a 30-day shim?",
  options: [
    { id: "drop", label: "Drop now", consequence: "Removes v1 immediately" },
    { id: "shim", label: "Keep 30d shim", consequence: "Delays cleanup by 30 days" },
  ],
  recommendation: { optionId: "drop", reason: "No remaining callers" },
  evidence: [repoRef("api", "API service")],
  urgency: "normal",
};

describe("StdTypedRef, StdBrief, BoundResolution, and NoAck", () => {
  it("constructs typed refs and rejects empty fields", () => {
    expect(caseRef("c-000001", "Conversation 1")).toEqual({
      kind: "case",
      id: "c-000001",
      title: "Conversation 1",
    });
    expect(projectRef("beta", "Beta project")).toEqual({
      kind: "project",
      id: "beta",
      title: "Beta project",
    });
    expect(repoRef("api", "API service")).toEqual({
      kind: "repo",
      id: "api",
      title: "API service",
    });
    expect(
      Schema.decodeUnknownSync(StdTypedRefSchema)({ kind: "pr", id: "42", title: "Drop v1" }),
    ).toEqual({ kind: "pr", id: "42", title: "Drop v1" });
    expect(() => caseRef("", "Missing id")).toThrow();
    expect(() => projectRef("beta", "")).toThrow();
    expect(Schema.decodeUnknownSync(NoAckSchema)(NO_ACK, { onExcessProperty: "error" })).toEqual({
      kind: "none",
    });
    expect(() =>
      Schema.decodeUnknownSync(NoAckSchema)(
        { kind: "none", extra: true },
        { onExcessProperty: "error" },
      ),
    ).toThrow();
    expect(BRIEF_VALIDATOR_ID).toBe("telar.std/brief/1");
  });

  it("validates StdBrief option uniqueness, recommendation membership, and closed keys", () => {
    expect(Result.isSuccess(decodeStdBrief(VALID_BRIEF))).toBe(true);
    expect(
      Result.isFailure(
        decodeStdBrief({
          ...VALID_BRIEF,
          options: [
            { id: "dup", label: "A", consequence: "C1" },
            { id: "dup", label: "B", consequence: "C2" },
          ],
          recommendation: { optionId: "dup", reason: "R" },
        }),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(
        decodeStdBrief({
          ...VALID_BRIEF,
          recommendation: { optionId: "missing", reason: "R" },
        }),
      ),
    ).toBe(true);
    expect(Result.isFailure(decodeStdBrief({ ...VALID_BRIEF, options: [] }))).toBe(true);
    expect(Result.isFailure(decodeStdBrief({ ...VALID_BRIEF, extra: true }))).toBe(true);
  });

  it("validates BoundResolution variants and rejects malformed payloads", () => {
    const decodeBound = Schema.decodeUnknownResult(BoundResolutionSchema);
    expect(
      Result.isSuccess(
        decodeBound({ _tag: "Hold", rationale: "still converging" }, { onExcessProperty: "error" }),
      ),
    ).toBe(true);
    expect(
      Result.isSuccess(
        decodeBound({ _tag: "Abort", reason: "stale" }, { onExcessProperty: "error" }),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(decodeBound({ _tag: "Hold", rationale: "" }, { onExcessProperty: "error" })),
    ).toBe(true);
    expect(
      Result.isFailure(
        decodeBound({ _tag: "Abort", reason: "stale", extra: 1 }, { onExcessProperty: "error" }),
      ),
    ).toBe(true);
  });

  it("derives exact DecisionClass for every admitted PendingOperation and rejects extra fields on ResolveDecision", () => {
    const ops: readonly (readonly [PendingOperation, string])[] = [
      [{ _tag: "SetPriority", project: "alpha", level: "high" }, "decide-as-user"],
      [{ _tag: "ScheduleWindow", project: "alpha", window: "now" }, "decide-as-user"],
      [{ _tag: "AcceptScope", project: "beta", scopeId: "v2" }, "decide-as-user"],
      [{ _tag: "ApproveSpend", budgetRef: "q4", maxUsd: 500 }, "money"],
      [{ _tag: "GrantCredential", secretRef: "env:K", target: "ci" }, "credentials"],
      [{ _tag: "SendExternalMessage", recipientRef: "ext:1", channel: "email" }, "people"],
      [{ _tag: "RemoveContract", contractRef: "ctr-9" }, "irreversible"],
    ];
    for (const [op, expected] of ops) {
      const decoded = Schema.decodeUnknownSync(PendingOperationSchema)(op, {
        onExcessProperty: "error",
      });
      expect(operationClass(decoded)).toBe(expected);
    }
    const decodeWait = Schema.decodeUnknownResult(WaitingOnYouAnswerSchema);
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
    expect(canonicalJcs({ b: 1, a: -0 })).toBe('{"a":0,"b":1}');
    expect(() => canonicalJcs(new Date(0))).toThrow(CanonicalJsonError);

    const tpl = parseLogicLessTemplate(
      "{{title}} (#{{count}}, urgent={{urgent}}) {{meta}}",
      SamplePayload,
    );
    expect(tpl.placeholders).toEqual(["title", "count", "urgent", "meta"]);
    expect(
      tpl.render({ title: "Ship v2", count: 3, urgent: true, meta: { b: "two", a: "one" } }),
    ).toBe('Ship v2 (#3, urgent=true) {"a":"one","b":"two"}');

    const rawTpl = parseLogicLessTemplate(
      "Raw: {{value}}",
      Schema.Struct({ value: Schema.Unknown }),
    );
    expect(() => rawTpl.render({ value: new Date(0) })).toThrow(TemplateError);

    const brief = Schema.decodeUnknownSync(StdBriefSchema)(VALID_BRIEF, {
      onExcessProperty: "error",
    });
    const rendered = AskBriefMessageKind.template.render({ brief });
    expect(rendered.startsWith("Brief: {")).toBe(true);
    expect(rendered).toContain('"ask":"Approve dropping v1 now or keep a 30-day shim?"');
    expect(AskBriefMessageKind.name).toBe("ask-brief");
    expect(AskBriefMessageKind.payloadSchema).toBe(AskBriefPayloadSchema);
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
      expect(() => parseLogicLessTemplate(bad, SamplePayload), bad).toThrow(TemplateError);
    }
    expect(() =>
      defineMessageKind({
        name: "Bad_Name",
        payloadSchema: SamplePayload,
        template: "{{title}}",
        ack: NO_ACK,
      }),
    ).toThrow(TemplateError);
  });
});
