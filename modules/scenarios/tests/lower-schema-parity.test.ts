import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  ApproveSpendOpSchema,
  AskBriefMessageKind,
  AskBriefPayloadSchema,
  NonReservedOperationSchema,
  PendingOperationSchema,
  StdBriefSchema,
  StdTypedRefSchema,
  WaitingOnYouAnswerSchema,
  decodeStdBrief,
} from "../../messages/index.ts";
import {
  answerArg,
  classDecl,
  className,
  defineSpec,
  lowerEffectSchema,
  messageDecl,
  messageKindName,
  positiveInt,
  protocolDecl,
  protocolName,
  roleName,
  rosterCap,
  rosterDecl,
  schemaName,
  specName,
  stateName,
  stepDecl,
  stepName,
  structSchema,
  viewPolicy,
  type SchemaName,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import {
  invokeTelar,
  resolvePinnedTelarBin,
  resolvePinnedTelarDesignDir,
  scenario,
  scenarioId,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const THEN = "then" as const;

const ProbeAnswerSchema = Schema.Union([
  Schema.TaggedStruct("CheckOp", { op: PendingOperationSchema }),
  Schema.TaggedStruct("CheckBrief", { brief: StdBriefSchema }),
  Schema.TaggedStruct("Done", {}),
]);

function buildParitySpec(): TelarSpecV1 {
  const refs = new Map<Schema.Top, SchemaName>([
    [StdTypedRefSchema, schemaName("typed-ref")],
    [StdBriefSchema, schemaName("std-brief")],
    [NonReservedOperationSchema, schemaName("non-reserved-op")],
    [ApproveSpendOpSchema, schemaName("approve-spend-op")],
    [PendingOperationSchema, schemaName("pending-op")],
  ]);
  const actor = roleName("actor");
  const open = stateName("open");
  const waiting = stateName("waiting");
  const closed = stateName("closed");

  return defineSpec({
    name: specName("lower-schema-parity"),
    governedBy: className("ops"),
    schemas: {
      "case-data": structSchema({}),
      "typed-ref": lowerEffectSchema(StdTypedRefSchema, { refs }),
      "std-brief": lowerEffectSchema(StdBriefSchema, { refs }),
      "non-reserved-op": lowerEffectSchema(NonReservedOperationSchema, { refs }),
      "approve-spend-op": lowerEffectSchema(ApproveSpendOpSchema, { refs }),
      "pending-op": lowerEffectSchema(PendingOperationSchema, { refs }),
      "probe-answer": lowerEffectSchema(ProbeAnswerSchema, { refs }),
      "wait-answer": lowerEffectSchema(WaitingOnYouAnswerSchema, { refs }),
      "ask-brief-payload": lowerEffectSchema(AskBriefPayloadSchema, { refs }),
    },
    classes: { ops: classDecl({ authorizedRoles: [actor] }) },
    roles: { actor: viewPolicy("all") },
    messages: {
      [AskBriefMessageKind.name]: messageDecl({
        payload: schemaName("ask-brief-payload"),
        template: AskBriefMessageKind.template.raw,
      }),
    },
    root: protocolName("probe"),
    protocols: {
      probe: protocolDecl({
        states: [open, waiting, closed],
        start: open,
        final: [closed],
        data: schemaName("case-data"),
        steps: [
          stepDecl({
            name: stepName("check-op"),
            from: open,
            to: open,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: schemaName("probe-answer"),
                variants: ["CheckOp"],
              },
            ],
            bound: { max: positiveInt(10), onLimit: actor },
          }),
          stepDecl({
            name: stepName("check-brief"),
            from: open,
            to: waiting,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: schemaName("probe-answer"),
                variants: ["CheckBrief"],
              },
            ],
            [THEN]: [
              {
                kind: "emit-message",
                messageKind: messageKindName(AskBriefMessageKind.name),
                toRole: actor,
                payloadMap: { brief: answerArg("brief") },
              },
            ],
            bound: { max: positiveInt(10), onLimit: actor },
          }),
          stepDecl({
            name: stepName("resolve-wait"),
            from: waiting,
            to: open,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: schemaName("wait-answer"),
                variants: ["ResolveDecision"],
              },
            ],
          }),
          stepDecl({
            name: stepName("finish"),
            from: open,
            to: closed,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: schemaName("probe-answer"),
                variants: ["Done"],
              },
            ],
          }),
        ],
      }),
    },
    roster: rosterDecl({
      seating: { actor: { provider: "provider-a", model: "model-v1", effort: "medium" } },
      caps: { "account-a": rosterCap(0.9) },
    }),
  });
}

describe("lowerEffectSchema runtime TS/Rust parity in pinned telar scenario run", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("matches TS decode and Rust telar scenario run at maxUsd boundaries, nested ops, extra keys, and Brief rendering", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const BriefFixtureSchema = Schema.Struct({
      valid: Schema.NonEmptyArray(
        Schema.Struct({ name: Schema.NonEmptyString, payload: StdBriefSchema }),
      ),
      invalid: Schema.NonEmptyArray(
        Schema.Struct({
          name: Schema.NonEmptyString,
          payload: Schema.Record(Schema.String, Schema.Unknown),
        }),
      ),
    });
    const briefFixture = Schema.decodeUnknownSync(BriefFixtureSchema)(
      JSON.parse(readFileSync(path.join(designDir, "examples", "std-brief-parity.json"), "utf8")),
    );
    const validBrief = briefFixture.valid[0].payload;
    const invalidBrief = briefFixture.invalid[0].payload;
    const expectedRendered = AskBriefMessageKind.template.render({ brief: validBrief });

    const decodeProbe = Schema.decodeUnknownResult(ProbeAnswerSchema);
    const decodeWait = Schema.decodeUnknownResult(WaitingOnYouAnswerSchema);

    const zeroSpend = {
      _tag: "CheckOp",
      op: { _tag: "ApproveSpend", budgetRef: "q4", maxUsd: 0 },
    } as const;
    const tinySpend = {
      _tag: "CheckOp",
      op: { _tag: "ApproveSpend", budgetRef: "q4", maxUsd: Number.MIN_VALUE },
    } as const;
    const centSpend = {
      _tag: "CheckOp",
      op: { _tag: "ApproveSpend", budgetRef: "q4", maxUsd: 0.01 },
    } as const;
    const nestedOps = [
      { _tag: "CheckOp", op: { _tag: "SetPriority", project: "alpha", level: "high" } },
      { _tag: "CheckOp", op: { _tag: "ScheduleWindow", project: "alpha", window: "next" } },
      { _tag: "CheckOp", op: { _tag: "AcceptScope", project: "beta", scopeId: "v2" } },
    ] as const;
    const extraResolve = {
      _tag: "ResolveDecision",
      outcome: "approve",
      rationale: "ok",
      extraKey: "smuggled",
    } as const;

    expect(Result.isFailure(decodeProbe(zeroSpend, { onExcessProperty: "error" }))).toBe(true);
    expect(Result.isSuccess(decodeProbe(tinySpend, { onExcessProperty: "error" }))).toBe(true);
    expect(Result.isSuccess(decodeProbe(centSpend, { onExcessProperty: "error" }))).toBe(true);
    for (const op of nestedOps) {
      expect(Result.isSuccess(decodeProbe(op, { onExcessProperty: "error" }))).toBe(true);
    }
    expect(Result.isFailure(decodeStdBrief(invalidBrief))).toBe(true);
    expect(Result.isFailure(decodeWait(extraResolve, { onExcessProperty: "error" }))).toBe(true);

    const built = scenario({
      id: scenarioId("t5/lower-schema-runtime-parity"),
      title: "TS and Rust runtime parity for lowered T5 schemas",
      spec: buildParitySpec(),
    })
      .open("$c1", { protocol: "probe", data: {} })
      .bindSeat("$s1", { binding: "all", role: "actor" })
      .answer(
        { case: "$c1", seat: "$s1", payload: zeroSpend },
        { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: tinySpend },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: centSpend },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: nestedOps[0] },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: nestedOps[1] },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: nestedOps[2] },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: { _tag: "CheckBrief", brief: invalidBrief } },
        { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: { _tag: "CheckBrief", brief: validBrief } },
        {
          expect: {
            states: { $c1: "waiting" },
            trail: {
              scope: "step",
              contains: [
                {
                  kind: "message-recorded",
                  message_kind: "ask-brief",
                  rendered: expectedRendered,
                },
              ],
            },
          },
        },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: extraResolve },
        { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
      )
      .answer(
        {
          case: "$c1",
          seat: "$s1",
          payload: { _tag: "ResolveDecision", outcome: "approve", rationale: "verified" },
        },
        { expect: { states: { $c1: "open" } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: { _tag: "Done" } },
        { expect: { phases: { $c1: "closed" } } },
      )
      .build();

    const dir = mkdtempSync(path.join(tmpdir(), "telar-lower-parity-"));
    try {
      const file = path.join(dir, "parity.scenario.json");
      writeFileSync(file, JSON.stringify(built));
      const check = invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT });
      expect(check.exitCode, check.stderr).toBe(0);
      const run = invokeTelar(bin, ["scenario", "run", file], { cwd: REPO_ROOT });
      expect(run.exitCode, run.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
