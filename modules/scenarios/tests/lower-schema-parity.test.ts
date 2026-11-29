import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import * as m from "../../messages/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { guildInstallation, type TelarSpecV1 } from "../../protocols/index.ts";
import {
  invokeTelar,
  resolvePinnedTelarBin,
  scenario,
  scenarioId,
  telarRunArgs,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function withRawScenario<T>(rawJson: string, fn: (file: string, dir: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), "telar-lower-parity-"));
  try {
    const file = path.join(dir, "parity.scenario.json");
    writeFileSync(file, rawJson);
    return fn(file, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function openConv() {
  return {
    protocol: "conversation",
    data: { kind: "subject", title: "Parity probe", doneWhen: "Done", area: "core", notes: [] },
  } as const;
}

function decideSpend(maxUsd: number) {
  return {
    _tag: "DecideSpend",
    operation: { _tag: "ApproveSpend", budgetRef: "q4", maxUsd },
    outcome: "approve",
    rationale: "parity check",
  } as const;
}

function buildRawMaxUsdScenario(guildSpec: TelarSpecV1, token: string): string {
  const built = scenario({
    id: scenarioId("t5/f2-underflow-parity"),
    title: "F2 raw-JSON maxUsd exact-number parity",
    spec: guildSpec,
  })
    .open("$c1", openConv())
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$c1",
        seat: "$user",
        payload: {
          _tag: "DecideSpend",
          operation: { _tag: "ApproveSpend", budgetRef: "q4", maxUsd: "__RAW_MAX_USD__" },
          outcome: "approve",
          rationale: "edge check",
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
  const guildSpec = guildInstallation(testConfig()).spec;

  const runRawScenario = (rawJson: string): void =>
    withRawScenario(rawJson, (file, dir) => {
      const check = invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT });
      expect(check.exitCode, check.stderr).toBe(0);
      const { runArgs } = telarRunArgs(JSON.parse(rawJson), dir);
      const run = invokeTelar(bin, ["scenario", "run", ...runArgs, file], {
        cwd: REPO_ROOT,
      });
      expect(run.exitCode, run.stderr).toBe(0);
    });

  it("matches TS decode and Rust telar scenario run against guildInstallation(testConfig())", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const BriefFixtureSchema = Schema.Struct({
      valid: Schema.NonEmptyArray(
        Schema.Struct({ name: Schema.NonEmptyString, payload: m.BriefSchema }),
      ),
      invalid: Schema.NonEmptyArray(
        Schema.Struct({
          name: Schema.NonEmptyString,
          payload: Schema.Record(Schema.String, Schema.Unknown),
        }),
      ),
      v2Render: Schema.NonEmptyArray(
        Schema.Struct({
          name: Schema.NonEmptyString,
          payload: m.BriefSchema,
          rendered: Schema.NonEmptyString,
        }),
      ),
    });
    const briefFixture = Schema.decodeUnknownSync(BriefFixtureSchema)(
      JSON.parse(readFileSync(path.join(designDir, "examples", "std-brief-parity.json"), "utf8")),
    );
    const validBrief = briefFixture.v2Render[0].payload;
    const invalidBrief = briefFixture.invalid[0].payload;
    const expectedRendered = briefFixture.v2Render[0].rendered;
    const decodeTalking = Schema.decodeUnknownResult(m.TalkingAnswerSchema);
    const decodeWait = Schema.decodeUnknownResult(m.WaitingOnYouAnswerSchema);

    const zeroSpend = decideSpend(0);
    const tinySpend = decideSpend(Number.MIN_VALUE);
    const centSpend = decideSpend(0.01);
    const nestedOps = [
      {
        _tag: "DecideNonReserved",
        operation: { _tag: "SetPriority", project: "alpha", level: "high" },
        outcome: "approve",
        rationale: "ok",
      },
      {
        _tag: "DecideNonReserved",
        operation: { _tag: "ScheduleWindow", project: "alpha", window: "next" },
        outcome: "approve",
        rationale: "ok",
      },
      {
        _tag: "DecideNonReserved",
        operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2" },
        outcome: "approve",
        rationale: "ok",
      },
    ] as const;
    const askOp = { _tag: "AcceptScope", project: "beta", scopeId: "v2" } as const;
    const extraResolve = {
      _tag: "ResolveDecision",
      outcome: "approve",
      rationale: "ok",
      extraKey: "smuggled",
    } as const;

    expect(Result.isFailure(decodeTalking(zeroSpend, { onExcessProperty: "error" }))).toBe(true);
    expect(Result.isSuccess(decodeTalking(tinySpend, { onExcessProperty: "error" }))).toBe(true);
    expect(Result.isSuccess(decodeTalking(centSpend, { onExcessProperty: "error" }))).toBe(true);
    for (const op of nestedOps) {
      expect(Result.isSuccess(decodeTalking(op, { onExcessProperty: "error" }))).toBe(true);
    }
    expect(Result.isFailure(m.decodeStdBrief({ ...validBrief, options: [] }))).toBe(true);
    expect(Result.isFailure(decodeWait(extraResolve, { onExcessProperty: "error" }))).toBe(true);

    const built = scenario({
      id: scenarioId("t5/lower-schema-runtime-parity"),
      title: "TS and Rust runtime parity for lowered guild installation schemas",
      spec: guildSpec,
    })
      .open("$c1", openConv())
      .bindSeat("$user", { binding: "all", role: "user" })
      .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
      .answer(
        { case: "$c1", seat: "$user", payload: zeroSpend },
        { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
      )
      .answer(
        { case: "$c1", seat: "$user", payload: tinySpend },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$user", payload: centSpend },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$user", payload: nestedOps[0] },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$user", payload: nestedOps[1] },
        { expect: { result: { ok: true } } },
      )
      .answer(
        { case: "$c1", seat: "$user", payload: nestedOps[2] },
        { expect: { result: { ok: true } } },
      )
      .answer(
        {
          case: "$c1",
          seat: "$cos",
          payload: { _tag: "AskNonReserved", brief: invalidBrief, operation: askOp },
        },
        { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
      )
      .answer(
        {
          case: "$c1",
          seat: "$cos",
          payload: { _tag: "AskNonReserved", brief: validBrief, operation: askOp },
        },
        {
          bind: { $cl1: { kind: "case", protocol: "clarity", parent: "$c1", index: -1 } },
          expect: { states: { $c1: "checking-brief" } },
        },
      )
      .bindSeat("$clarity", {
        binding: "case",
        role: "reviewer",
        case: "$cl1",
        labels: { rung: "cheap" },
      })
      .answer(
        {
          case: "$cl1",
          seat: "$clarity",
          payload: { option: "yes", probability: 0.95, cost: 0.001, rationale: "Brief is clear" },
        },
        {
          expect: {
            states: { $c1: "waiting-on-you" },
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
        { case: "$c1", seat: "$user", payload: extraResolve },
        { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
      )
      .answer(
        {
          case: "$c1",
          seat: "$user",
          payload: { _tag: "ResolveDecision", outcome: "approve", rationale: "verified" },
        },
        { expect: { states: { $c1: "talking" } } },
      )
      .answer(
        { case: "$c1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "done" } },
        { expect: { phases: { $c1: "closed" } } },
      )
      .build();

    runRawScenario(JSON.stringify(built));
  });

  it("accepts raw-JSON maxUsd 5e-324 on both TS and pinned telar (F4 control)", () => {
    const raw =
      '{"_tag":"DecideSpend","operation":{"_tag":"ApproveSpend","budgetRef":"q4","maxUsd":5e-324},"outcome":"approve","rationale":"edge"}';
    expect(
      Result.isSuccess(Schema.decodeUnknownResult(m.TalkingAnswerSchema)(JSON.parse(raw))),
    ).toBe(true);
    runRawScenario(buildRawMaxUsdScenario(guildSpec, "5e-324"));
  });

  it("refuses raw-JSON maxUsd 1e-324 underflow on TS and telar check scenario (F2/F4)", () => {
    const raw =
      '{"_tag":"DecideSpend","operation":{"_tag":"ApproveSpend","budgetRef":"q4","maxUsd":1e-324},"outcome":"approve","rationale":"edge"}';
    expect(
      Result.isFailure(Schema.decodeUnknownResult(m.TalkingAnswerSchema)(JSON.parse(raw))),
    ).toBe(true);
    const check = withRawScenario(buildRawMaxUsdScenario(guildSpec, "1e-324"), (file) =>
      invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT }),
    );
    expect(check.exitCode).not.toBe(0);
    const out = `${check.stdout}\n${check.stderr}`;
    expect(out).toContain("steps[2].input.payload.operation.maxUsd");
    expect(out).toMatch(/number\s+1e-324.*canonical JSON/i);
  });
});
