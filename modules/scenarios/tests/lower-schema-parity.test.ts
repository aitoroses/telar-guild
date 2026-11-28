import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as m from "../../messages/index.ts";
import * as p from "../../protocols/index.ts";
import {
  invokeTelar,
  resolvePinnedTelarBin,
  resolvePinnedTelarDesignDir,
  scenario,
  scenarioId,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const THEN = "then" as const;

const TightBoundNumberSchema = Schema.Finite.pipe(
  Schema.check(Schema.isGreaterThan(10)),
  Schema.check(Schema.isGreaterThan(0)),
);
const ProbeAnswerSchema = Schema.Union([
  Schema.TaggedStruct("CheckOp", { op: m.PendingOperationSchema }),
  Schema.TaggedStruct("CheckTightBound", { amount: TightBoundNumberSchema }),
  Schema.TaggedStruct("CheckBrief", { brief: m.StdBriefSchema }),
  Schema.TaggedStruct("Done", {}),
]);

function buildParitySpec(): p.TelarSpecV1 {
  const refs = new Map<Schema.Top, p.SchemaName>([
    [m.StdTypedRefSchema, p.schemaName("typed-ref")],
    [m.StdBriefSchema, p.schemaName("std-brief")],
    [m.NonReservedOperationSchema, p.schemaName("non-reserved-op")],
    [m.ApproveSpendOpSchema, p.schemaName("approve-spend-op")],
    [m.PendingOperationSchema, p.schemaName("pending-op")],
  ]);
  const [actor, open, waiting, closed] = [
    p.roleName("actor"),
    p.stateName("open"),
    p.stateName("waiting"),
    p.stateName("closed"),
  ];
  return p.defineSpec({
    name: p.specName("lower-schema-parity"),
    governedBy: p.className("ops"),
    schemas: {
      "case-data": p.structSchema({}),
      "typed-ref": p.lowerEffectSchema(m.StdTypedRefSchema, { refs }),
      "std-brief": p.lowerEffectSchema(m.StdBriefSchema, { refs }),
      "non-reserved-op": p.lowerEffectSchema(m.NonReservedOperationSchema, { refs }),
      "approve-spend-op": p.lowerEffectSchema(m.ApproveSpendOpSchema, { refs }),
      "pending-op": p.lowerEffectSchema(m.PendingOperationSchema, { refs }),
      "probe-answer": p.lowerEffectSchema(ProbeAnswerSchema, { refs }),
      "wait-answer": p.lowerEffectSchema(m.WaitingOnYouAnswerSchema, { refs }),
      "ask-brief-payload": p.lowerEffectSchema(m.AskBriefPayloadSchema, { refs }),
    },
    classes: { ops: p.classDecl({ authorizedRoles: [actor] }) },
    roles: { actor: p.viewPolicy("all") },
    messages: {
      [m.AskBriefMessageKind.name]: p.messageDecl({
        payload: p.schemaName("ask-brief-payload"),
        template: m.AskBriefMessageKind.template.raw,
      }),
    },
    root: p.protocolName("probe"),
    protocols: {
      probe: p.protocolDecl({
        states: [open, waiting, closed],
        start: open,
        final: [closed],
        data: p.schemaName("case-data"),
        steps: [
          p.stepDecl({
            name: p.stepName("check-op"),
            from: open,
            to: open,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: p.schemaName("probe-answer"),
                variants: ["CheckOp", "CheckTightBound"],
              },
            ],
            bound: { max: p.positiveInt(12), onLimit: actor },
          }),
          p.stepDecl({
            name: p.stepName("check-brief"),
            from: open,
            to: waiting,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: p.schemaName("probe-answer"),
                variants: ["CheckBrief"],
              },
            ],
            [THEN]: [
              {
                kind: "emit-message",
                messageKind: p.messageKindName(m.AskBriefMessageKind.name),
                toRole: actor,
                payloadMap: { brief: p.answerArg("brief") },
              },
            ],
            bound: { max: p.positiveInt(10), onLimit: actor },
          }),
          p.stepDecl({
            name: p.stepName("resolve-wait"),
            from: waiting,
            to: open,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: p.schemaName("wait-answer"),
                variants: ["ResolveDecision"],
              },
            ],
          }),
          p.stepDecl({
            name: p.stepName("finish"),
            from: open,
            to: closed,
            needs: [
              {
                kind: "answer",
                roles: [actor],
                shape: p.schemaName("probe-answer"),
                variants: ["Done"],
              },
            ],
          }),
        ],
      }),
    },
    roster: p.rosterDecl({
      seating: { actor: { provider: "provider-a", model: "model-v1", effort: "medium" } },
      caps: { "account-a": p.rosterCap(0.9) },
    }),
  });
}

function withRawScenario<T>(rawJson: string, fn: (file: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), "telar-lower-parity-"));
  try {
    const file = path.join(dir, "parity.scenario.json");
    writeFileSync(file, rawJson);
    return fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildRawMaxUsdScenario(token: string): string {
  const built = scenario({
    id: scenarioId("t5/f2-underflow-parity"),
    title: "F2 raw-JSON maxUsd exact-number parity",
    spec: buildParitySpec(),
  })
    .open("$c1", { protocol: "probe", data: {} })
    .bindSeat("$s1", { binding: "all", role: "actor" })
    .answer(
      {
        case: "$c1",
        seat: "$s1",
        payload: {
          _tag: "CheckOp",
          op: { _tag: "ApproveSpend", budgetRef: "q4", maxUsd: "__RAW_MAX_USD__" },
        },
      },
      { expect: { result: { ok: true } } },
    )
    .build();
  const raw = JSON.stringify(built).replace('"__RAW_MAX_USD__"', token);
  expect(raw).toContain(`"maxUsd":${token}`);
  return raw;
}

describe("lowerEffectSchema runtime TS/Rust parity in pinned telar scenario run", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  const runRawScenario = (rawJson: string): void =>
    withRawScenario(rawJson, (file) => {
      const check = invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT });
      expect(check.exitCode, check.stderr).toBe(0);
      const run = invokeTelar(bin, ["scenario", "run", file], { cwd: REPO_ROOT });
      expect(run.exitCode, run.stderr).toBe(0);
    });

  it("matches TS decode and Rust telar scenario run at maxUsd boundaries, repeated bounds, nested ops, extra keys, and Brief rendering", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const BriefFixtureSchema = Schema.Struct({
      valid: Schema.NonEmptyArray(
        Schema.Struct({ name: Schema.NonEmptyString, payload: m.StdBriefSchema }),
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
    const expectedRendered = m.AskBriefMessageKind.template.render({ brief: validBrief });
    const decodeProbe = Schema.decodeUnknownResult(ProbeAnswerSchema);
    const decodeWait = Schema.decodeUnknownResult(m.WaitingOnYouAnswerSchema);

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
    expect(Result.isFailure(decodeProbe({ _tag: "CheckTightBound", amount: 5 }))).toBe(true);
    expect(Result.isSuccess(decodeProbe({ _tag: "CheckTightBound", amount: 11 }))).toBe(true);
    for (const op of nestedOps) {
      expect(Result.isSuccess(decodeProbe(op, { onExcessProperty: "error" }))).toBe(true);
    }
    expect(Result.isFailure(m.decodeStdBrief(invalidBrief))).toBe(true);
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
        { case: "$c1", seat: "$s1", payload: { _tag: "CheckTightBound", amount: 5 } },
        { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
      )
      .answer(
        { case: "$c1", seat: "$s1", payload: { _tag: "CheckTightBound", amount: 11 } },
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

    runRawScenario(JSON.stringify(built));
  });

  it("accepts raw-JSON maxUsd 5e-324 on both TS and pinned telar (F4 control)", () => {
    const raw = '{"_tag":"CheckOp","op":{"_tag":"ApproveSpend","budgetRef":"q4","maxUsd":5e-324}}';
    expect(Result.isSuccess(Schema.decodeUnknownResult(ProbeAnswerSchema)(JSON.parse(raw)))).toBe(
      true,
    );
    runRawScenario(buildRawMaxUsdScenario("5e-324"));
  });

  // Waiting on telar#45 exact-number pin advance; flip to `it` when telar-pin.json advances.
  it.fails("refuses raw-JSON maxUsd 1e-324 underflow on TS and telar check scenario (F2/F4)", () => {
    const raw = '{"_tag":"CheckOp","op":{"_tag":"ApproveSpend","budgetRef":"q4","maxUsd":1e-324}}';
    expect(Result.isFailure(Schema.decodeUnknownResult(ProbeAnswerSchema)(JSON.parse(raw)))).toBe(
      true,
    );
    const check = withRawScenario(buildRawMaxUsdScenario("1e-324"), (file) =>
      invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT }),
    );
    expect(check.exitCode).not.toBe(0);
    const out = `${check.stdout}\n${check.stderr}`;
    expect(out).toContain("steps[2].input.payload.op.maxUsd");
    expect(out).toMatch(/number\s+1e-324.*canonical JSON/i);
  });
});
