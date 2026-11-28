import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  AskBriefMessageKind,
  AskBriefPayloadSchema,
  BRIEF_VALIDATOR_ID,
  BoundResolutionSchema,
  NO_ACK,
  NoAckSchema,
  PendingOperationSchema,
  StdBriefSchema,
  StdTypedRefSchema,
  TemplateError,
  WaitingOnYouAnswerSchema,
  caseRef,
  decodeStdBrief,
  defineMessageKind,
  operationClass,
  parseLogicLessTemplate,
  projectRef,
  repoRef,
  type PendingOperation,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function loadParityFixture(file: string): {
  readonly valid: readonly { readonly name: string; readonly payload: unknown }[];
  readonly invalid: readonly { readonly name: string; readonly payload: unknown }[];
} {
  const envCheckout = process.env["TELAR_CHECKOUT"];
  const roots = envCheckout
    ? [path.resolve(REPO_ROOT, envCheckout)]
    : [path.join(REPO_ROOT, ".telar", "src"), path.resolve(REPO_ROOT, "..", "telar")];
  const filePath = roots
    .map((r) => path.join(r, "docs", "design", "examples", file))
    .find((p) => existsSync(p));
  if (filePath === undefined) {
    throw new Error(`Pinned telar parity fixture ${file} not found in ${roots.join(", ")}`);
  }
  const raw: unknown = JSON.parse(readFileSync(filePath, "utf8"));
  const CaseSchema = Schema.Struct({ name: Schema.NonEmptyString, payload: Schema.Unknown });
  const FixtureSchema = Schema.Struct({
    valid: Schema.Array(CaseSchema),
    invalid: Schema.Array(CaseSchema),
  });
  return Schema.decodeUnknownSync(FixtureSchema)(raw);
}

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

  it("matches every valid and invalid case in pinned std-brief-parity.json", () => {
    const fixture = loadParityFixture("std-brief-parity.json");
    expect(fixture.valid.length).toBeGreaterThanOrEqual(2);
    expect(fixture.invalid.length).toBeGreaterThanOrEqual(4);
    for (const c of fixture.valid) {
      const res = decodeStdBrief(c.payload);
      expect(Result.isSuccess(res), `expected valid brief ${c.name}`).toBe(true);
    }
    for (const c of fixture.invalid) {
      const res = decodeStdBrief(c.payload);
      expect(Result.isFailure(res), `expected invalid brief ${c.name}`).toBe(true);
    }
  });

  it("matches every valid and invalid case in pinned bound-resolution-parity.json", () => {
    const fixture = loadParityFixture("bound-resolution-parity.json");
    const decodeBound = Schema.decodeUnknownResult(BoundResolutionSchema);
    expect(fixture.valid.length).toBeGreaterThanOrEqual(2);
    expect(fixture.invalid.length).toBeGreaterThanOrEqual(5);
    for (const c of fixture.valid) {
      const res = decodeBound(c.payload, { onExcessProperty: "error" });
      expect(Result.isSuccess(res), `expected valid bound resolution ${c.name}`).toBe(true);
    }
    for (const c of fixture.invalid) {
      const res = decodeBound(c.payload, { onExcessProperty: "error" });
      expect(Result.isFailure(res), `expected invalid bound resolution ${c.name}`).toBe(true);
    }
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

describe("parseLogicLessTemplate and defineMessageKind", () => {
  const SamplePayload = Schema.Struct({
    title: Schema.NonEmptyString,
    count: Schema.Int,
    urgent: Schema.Boolean,
    meta: Schema.Struct({ b: Schema.NonEmptyString, a: Schema.NonEmptyString }),
  });

  it("renders strings verbatim, booleans/numbers as JSON, and objects via RFC 8785 JCS", () => {
    const tpl = parseLogicLessTemplate(
      "{{title}} (#{{count}}, urgent={{urgent}}) {{meta}}",
      SamplePayload,
    );
    expect(tpl.placeholders).toEqual(["title", "count", "urgent", "meta"]);
    expect(
      tpl.render({ title: "Ship v2", count: 3, urgent: true, meta: { b: "two", a: "one" } }),
    ).toBe('Ship v2 (#3, urgent=true) {"a":"one","b":"two"}');

    const fixture = loadParityFixture("std-brief-parity.json");
    const first = fixture.valid[0];
    const brief = Schema.decodeUnknownSync(StdBriefSchema)(first?.payload, {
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
