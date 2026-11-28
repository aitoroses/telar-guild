import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { BoundResolutionSchema } from "../../messages/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { invokeTelar, resolvePinnedTelarBin, scenario, scenarioId } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const NE = Schema.NonEmptyString;
const Rec = Schema.Record(Schema.String, Schema.Unknown);
const BriefFixture = Schema.Struct({
  valid: Schema.NonEmptyArray(Schema.Struct({ name: NE, payload: Rec })),
  invalid: Schema.NonEmptyArray(Schema.Struct({ name: NE, payload: Rec })),
  v2Invalid: Schema.NonEmptyArray(
    Schema.Struct({ name: NE, expectedPath: NE, token: NE, payload: Rec }),
  ),
  v2Render: Schema.NonEmptyArray(Schema.Struct({ name: NE, payload: Rec, rendered: NE })),
});
const ProseFixture = Schema.Struct({
  valid: Schema.NonEmptyArray(Schema.Struct({ name: NE, value: NE })),
  invalid: Schema.NonEmptyArray(Schema.Struct({ name: NE, value: NE, token: NE, fix: NE })),
});
const BoundFixture = Schema.Struct({
  valid: Schema.NonEmptyArray(Schema.Struct({ name: NE, payload: Schema.Unknown })),
  invalid: Schema.NonEmptyArray(Schema.Struct({ name: NE, payload: Schema.Unknown })),
});
const loadJson = (file: string): unknown =>
  JSON.parse(
    readFileSync(
      path.join(resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT }), "examples", file),
      "utf8",
    ),
  );

function runParityScenario(bin: ReturnType<typeof resolvePinnedTelarBin>, sc: unknown): void {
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
}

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
  payload: {
    _tag: "Order",
    project: "demo-app",
    title: "Prose check",
    doneWhen: "Done",
    subtraction,
  },
});

describe("pinned telar message parity fixtures", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
  const spec = guildInstallation(
    testConfig({ defaults: { maxExchangesPerConversation: 100 } }),
  ).spec;
  const openConv = {
    protocol: "conversation",
    data: { kind: "subject", title: "Parity", doneWhen: "Done", area: "core", notes: [] },
  } as const;

  it("matches every case in pinned std-prose-parity.json through guildInstallation", () => {
    const fixture = Schema.decodeUnknownSync(ProseFixture)(loadJson("std-prose-parity.json"));
    let b = scenario({ id: scenarioId("t6/std-prose-parity"), title: "prose parity", spec })
      .open("$c1", openConv)
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" });
    for (const c of fixture.valid) {
      b = b.answer(order(c.value), { note: c.name, expect: { result: { ok: true } } });
    }
    for (const c of fixture.invalid) {
      b = b.answer(order(c.value), {
        note: c.name,
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/subtraction", code: "validator:telar.std/prose/1", fix: c.fix }],
          },
        },
      });
    }
    runParityScenario(bin, b.build());
  });

  it("matches every valid, invalid, v2Invalid, and v2Render case in std-brief-parity.json", () => {
    const fixture = Schema.decodeUnknownSync(BriefFixture)(loadJson("std-brief-parity.json"));
    let b = scenario({ id: scenarioId("t6/std-brief-parity"), title: "brief parity", spec })
      .open("$c1", openConv)
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .bindSeat("$user", { binding: "all", role: "user" });
    const reply = {
      case: "$c1" as const,
      seat: "$user" as const,
      payload: { _tag: "UserReply", reply: "ok" },
    };
    for (const c of fixture.valid) {
      b = b
        .answer(ask(c.payload), { note: c.name, expect: { states: { $c1: "waiting-on-you" } } })
        .answer(reply);
    }
    for (const c of fixture.invalid) {
      b = b.answer(ask(c.payload), {
        note: c.name,
        expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } },
      });
    }
    for (const c of fixture.v2Invalid) {
      const code =
        c.token === "one line" ? "validator:telar.std/brief/2" : "validator:telar.std/prose/1";
      b = b.answer(ask(c.payload), {
        note: c.name,
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: `/brief${c.expectedPath}`, code }],
          },
        },
      });
    }
    for (const c of fixture.v2Render) {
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
    runParityScenario(bin, b.build());
  });

  it("matches every valid and invalid case in pinned bound-resolution-parity.json", () => {
    const fixture = Schema.decodeUnknownSync(BoundFixture)(
      loadJson("bound-resolution-parity.json"),
    );
    const decodeBound = Schema.decodeUnknownResult(BoundResolutionSchema);
    for (const c of fixture.valid) {
      expect(Result.isSuccess(decodeBound(c.payload, { onExcessProperty: "error" })), c.name).toBe(
        true,
      );
    }
    for (const c of fixture.invalid) {
      expect(Result.isFailure(decodeBound(c.payload, { onExcessProperty: "error" })), c.name).toBe(
        true,
      );
    }
  });
});
