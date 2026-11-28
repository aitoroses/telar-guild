import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { BoundResolutionSchema, decodeStdBrief } from "../../messages/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { invokeTelar, resolvePinnedTelarBin, scenario, scenarioId } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const NE = Schema.NonEmptyString;
const Rec = Schema.Record(Schema.String, Schema.Unknown);
const arr = <F extends Schema.Struct.Fields>(fields: F) =>
  Schema.NonEmptyArray(Schema.Struct({ name: NE, ...fields }));
const load = <A>(schema: Schema.Decoder<A>, file: string): A => {
  const p = path.join(resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT }), "examples", file);
  return Schema.decodeUnknownSync(schema)(JSON.parse(readFileSync(p, "utf8")));
};
const badShape = (
  fields?: readonly { readonly path: string; readonly code: string; readonly fix?: string }[],
) => ({
  result: { ok: false as const, code: "INVALID_ANSWER_SHAPE", ...(fields ? { fields } : {}) },
});
const ask = (brief: Readonly<Record<string, unknown>>) => ({
  case: "$c1" as const,
  seat: "$cos" as const,
  payload: {
    _tag: "AskNonReserved",
    brief,
    operation: { _tag: "AcceptScope", project: "demo-app", scopeId: "v2" },
  },
});
const order = (subtraction: string) => ({
  case: "$c1" as const,
  seat: "$cos" as const,
  payload: { _tag: "Order", project: "demo-app", title: "Prose", doneWhen: "Done", subtraction },
});
const reply = {
  case: "$c1" as const,
  seat: "$user" as const,
  payload: { _tag: "UserReply", reply: "ok" },
};

describe("pinned telar message parity fixtures", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
  const spec = guildInstallation(
    testConfig({ defaults: { maxExchangesPerConversation: 100 } }),
  ).spec;
  const runSc = (sc: unknown): void => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-msg-parity-"));
    try {
      const file = path.join(dir, "parity.scenario.json");
      writeFileSync(file, JSON.stringify(sc));
      expect(invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT }).exitCode).toBe(0);
      const run = invokeTelar(bin, ["scenario", "run", file], { cwd: REPO_ROOT });
      expect(run.exitCode, run.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const baseSc = (id: string) =>
    scenario({ id: scenarioId(id), title: id, spec })
      .open("$c1", {
        protocol: "conversation",
        data: { kind: "subject", title: "Parity", doneWhen: "Done", area: "core", notes: [] },
      })
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .bindSeat("$user", { binding: "all", role: "user" });

  it("matches std-prose-parity, std-brief-parity, scalar maxLength, and bound-resolution-parity", () => {
    const prose = load(
      Schema.Struct({ valid: arr({ value: NE }), invalid: arr({ value: NE, token: NE, fix: NE }) }),
      "std-prose-parity.json",
    );
    let p = baseSc("t6/std-prose-parity");
    for (const c of prose.valid)
      p = p.answer(order(c.value), { note: c.name, expect: { result: { ok: true } } });
    for (const c of prose.invalid)
      p = p.answer(order(c.value), {
        note: c.name,
        expect: badShape([
          { path: "/subtraction", code: "validator:telar.std/prose/1", fix: c.fix },
        ]),
      });
    runSc(p.build());

    const fx = load(
      Schema.Struct({
        valid: arr({ payload: Rec }),
        invalid: arr({ payload: Rec }),
        v2Invalid: arr({ expectedPath: NE, token: NE, payload: Rec }),
        v2Render: arr({ payload: Rec, rendered: NE }),
      }),
      "std-brief-parity.json",
    );
    let b = baseSc("t6/std-brief-parity");
    for (const c of fx.valid)
      b = b
        .answer(ask(c.payload), { note: c.name, expect: { states: { $c1: "waiting-on-you" } } })
        .answer(reply);
    for (const c of fx.invalid) b = b.answer(ask(c.payload), { note: c.name, expect: badShape() });
    for (const c of fx.v2Invalid) {
      const code =
        c.token === "one line" ? "validator:telar.std/brief/2" : "validator:telar.std/prose/1";
      b = b.answer(ask(c.payload), {
        note: c.name,
        expect: badShape([{ path: `/brief${c.expectedPath}`, code }]),
      });
    }
    for (const c of fx.v2Render) {
      b = b
        .answer(ask(c.payload), {
          note: c.name,
          expect: {
            trail: {
              scope: "step",
              contains: [
                {
                  kind: "message-recorded",
                  message_kind: "ask-brief",
                  to_role: "user",
                  rendered: c.rendered,
                },
              ],
            },
          },
        })
        .answer(reply);
    }
    for (const [h, ok] of [
      ["🙂".repeat(41), true],
      ["🙂".repeat(80), true],
      ["🙂".repeat(81), false],
    ] as const) {
      const candidate = { ...fx.valid[0].payload, headline: h };
      expect(Result.isSuccess(decodeStdBrief(candidate))).toBe(ok);
      b = ok
        ? b.answer(ask(candidate), { expect: { states: { $c1: "waiting-on-you" } } }).answer(reply)
        : b.answer(ask(candidate), {
            expect: badShape([{ path: "/brief/headline", code: "too-long" }]),
          });
    }
    runSc(b.build());

    const bound = load(
      Schema.Struct({
        valid: arr({ payload: Schema.Unknown }),
        invalid: arr({ payload: Schema.Unknown }),
      }),
      "bound-resolution-parity.json",
    );
    const decodeBound = Schema.decodeUnknownResult(BoundResolutionSchema);
    for (const c of bound.valid)
      expect(Result.isSuccess(decodeBound(c.payload, { onExcessProperty: "error" })), c.name).toBe(
        true,
      );
    for (const c of bound.invalid)
      expect(Result.isFailure(decodeBound(c.payload, { onExcessProperty: "error" })), c.name).toBe(
        true,
      );
  });
});
