import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  NO_ACK,
  defaultMissPolicy,
  durationMs,
  schemaRef,
  type AckDecl,
} from "../../messages/index.ts";
import { CanonicalJsonError, canonicalJcs, type CanonicalJson } from "../../primitives/index.ts";
import * as p from "../index.ts";
import type { CompiledSpec, TelarSpecV1 } from "../index.ts";

const ver = p.structSchema({
  version: { schema: p.stringSchema({ brand: "ReleaseVersion", nonEmpty: true }) },
});
const owner = p.roleName("owner");
const [b, v, r] = [p.stateName("boarded"), p.stateName("verified"), p.stateName("released")];
const [ci, health] = [p.checkId("release.ci-green"), p.checkId("release.health-ok")];
const vArgs = { version: p.fieldArg("version") };
const st = (n: string, from: p.StateName, to: p.StateName, c: p.CheckId): p.StepDecl =>
  p.stepDecl({ name: p.stepName(n), from, to, needs: [p.checkNeed(c, vArgs)] });
const mkRoster = (model: string, cap: number): TelarSpecV1["roster"] =>
  p.rosterDecl({
    seating: { owner: { provider: "provider-a", model, effort: "medium" } },
    caps: { "account-a": p.rosterCap(cap) },
  });
const baseSpec = (
  extra: readonly p.StepDecl[] = [],
  roster = mkRoster("model-v1", 0.9),
): TelarSpecV1 =>
  p.defineSpec({
    name: p.specName("check-gated-release"),
    governedBy: p.className("spec-change"),
    schemas: { "release-data": ver, "ci-input": ver, "health-input": ver },
    classes: { "spec-change": p.classDecl({ authorizedRoles: [owner] }) },
    roles: { owner: p.viewPolicy("all") },
    checks: {
      "release.ci-green": p.checkDecl(p.schemaName("ci-input")),
      "release.health-ok": p.checkDecl(p.schemaName("health-input")),
    },
    root: p.protocolName("release"),
    protocols: {
      release: p.protocolDecl({
        states: [b, v, r],
        start: b,
        final: [r],
        data: p.schemaName("release-data"),
        steps: [st("verify-ci", b, v, ci), st("verify-health", v, r, health), ...extra],
      }),
    },
    roster,
  });
const sparse = (n: number): number[] => Object.assign([] as number[], { length: n });

describe("canonicalJcs & compileSpec", () => {
  it("matches JCS byte vectors, UTF-16 order, and rejects invalid inputs", () => {
    expect(canonicalJcs({ b: "Revisión — café 日本語", a: '"q" \\s\n\t\u001f' })).toBe(
      '{"a":"\\"q\\" \\\\s\\n\\t\\u001f","b":"Revisión — café 日本語"}',
    );
    const nums = { tiny: 1e-7, small: 0.000001, huge: 1e21, whole: 42, negZero: -0, frac: 0.75 };
    expect(canonicalJcs(nums)).toBe(
      '{"frac":0.75,"huge":1e+21,"negZero":0,"small":0.000001,"tiny":1e-7,"whole":42}',
    );
    const rawNums = '{"negZero":-0.0,"whole":42.0,"tiny":1e-07,"huge":1E+21,"small":0.0000010}';
    expect(canonicalJcs(JSON.parse(rawNums))).toBe(
      '{"huge":1e+21,"negZero":0,"small":0.000001,"tiny":1e-7,"whole":42}',
    );
    expect(canonicalJcs({ "\uE000": 1, "😀": 2 })).toBe('{"😀":2,"\uE000":1}');
    const holey: unknown[] = [1];
    holey.length = 3;
    for (const x of [NaN, Infinity, -Infinity, "\uD800", "\uDC00", "ok\uD800x"]) {
      expect(() => canonicalJcs(x)).toThrow(CanonicalJsonError);
    }
    for (const x of [{ "\uD800": "k" }, sparse(1), sparse(2), holey, new Date(0)]) {
      expect(() => canonicalJcs(x)).toThrow(CanonicalJsonError);
    }
    const base = baseSpec();
    const holeyRepos: string[] = [];
    holeyRepos.length = 2;
    expect(() =>
      p.compileSpec({
        ...base,
        roster: { ...base.roster, grants: { x: { git: { repos: holeyRepos } } } },
      }),
    ).toThrow(p.SchemaValidationError);
  });

  it("matches exact cases/roster/spec hashes", () => {
    const r0 = "2fded0fc23ce57ce3e42b8d1ba65f1150dc9a64075b71c3dcf377f06ea3d7e1e";
    const c0 = "fb659dcbe41290a7312273436db95ec3766923d4a587565e0ad699c360e5eaab";
    const reopen = p.stepDecl({
      name: p.stepName("reopen-verification"),
      from: v,
      to: b,
      needs: [p.checkNeed(ci, vArgs)],
      bound: { max: p.positiveInt(50), onLimit: owner },
      optional: true,
    });
    const vecs = [
      [baseSpec(), c0, r0, "ae037cfb620bff4d45fbd7e46caed3f43d91939bf47024496dd18d4da57365e0"],
      [
        baseSpec([], mkRoster("model-v2", 0.75)),
        c0,
        "b91af22a422d7aa2f42efaefbc82bc41fe1a11f198a69b033b32e95f14be850e",
        "189ecb325f5d0c4df6fa32999cf5c50b0b90eb213ca4a289e5c9a3f8ba196771",
      ],
      [
        baseSpec([reopen]),
        "d371796aec84d8138e56e9d141c7d4eaa1b4814c3919c2dd291f72520cb73220",
        r0,
        "4d232b446167dee0eab0d7f3c29fb77f060d1dab154b53ced221bf4b8dc54919",
      ],
    ] as const;
    for (const [spec, casesHash, rosterHash, specHash] of vecs) {
      expect(p.hashSpec(spec)).toEqual({ casesHash, rosterHash, specHash });
    }
  });

  it("rejects malformed branded inputs, schema-invalid specs (F4), and keeps types opaque", () => {
    for (const s of ["BadName", "bad_name"]) expect(() => p.protocolName(s)).toThrow();
    for (const n of [0, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => p.positiveInt(n)).toThrow();
    for (const n of [NaN, Infinity]) expect(() => p.finiteNumber(n)).toThrow();
    for (const n of [0, -0.1, 1.01]) expect(() => p.rosterCap(n)).toThrow();
    for (const n of [0, -1]) expect(() => p.positiveNumber(n)).toThrow();
    expect(() => p.checkId("a.b.c")).toThrow();
    expect(() => p.validatorId("telar.std/brief/0")).toThrow();
    expect(p.validatorId("telar.std/brief/1")).toBe("telar.std/brief/1");
    expect([p.rosterCap(0.0001), p.rosterCap(1), p.positiveNumber(1e-7)]).toEqual([
      0.0001, 1, 1e-7,
    ]);
    const base = baseSpec();
    const z = p.finiteNumber(0);
    // @ts-expect-error FiniteNumber is not a valid RosterCap
    const badCap: TelarSpecV1 = { ...base, roster: { ...base.roster, caps: { x: z } } };
    // @ts-expect-error FiniteNumber is not a valid PositiveNumber
    const badSpend: TelarSpecV1 = { ...base, roster: { ...base.roster, spendCapUsd: z } };
    expect(() => p.compileSpec(badCap)).toThrow(/roster\.caps\.x/);
    expect(() => p.compileSpec(badSpend)).toThrow(/roster\.spendCapUsd/);
    const withSchema = (k: string, s: p.TypeSchema): TelarSpecV1 => ({
      ...base,
      schemas: { ...base.schemas, [k]: s },
    });
    expect(() => p.compileSpec(withSchema("dupe", p.enumSchema(["x", "x"])))).toThrow(
      /values\[1\]/,
    );
    expect(() => p.compileSpec(withSchema("bad", p.stringSchema({ brand: "" })))).toThrow(/brand/);
    expect(() => p.compileSpec(withSchema("bad", p.stringSchema({ brand: "\ud800" })))).toThrow(
      p.SchemaValidationError,
    );
    const badToString = { ...base, toString: "not a schema property" };
    expect(() => p.compileSpec(badToString)).toThrow(/unknown field toString/);
    for (const k of ["constructor", "__proto__"] as const) {
      const bad: TelarSpecV1 = Object.defineProperty({ ...base }, k, {
        value: "not a schema property",
        enumerable: true,
      });
      expect(() => p.compileSpec(bad)).toThrow(new RegExp(`unknown field ${k}`));
    }
    const rawProto = `${p.compileSpec(base).canonical.slice(0, -1)},"__proto__":"x"}`;
    expect(() => p.validateSpecAgainstPublishedSchema(JSON.parse(rawProto))).toThrow(/__proto__/);
    // @ts-expect-error raw string is not CanonicalJson
    const badCanonical: CanonicalJson = "{}";
    const forged = Schema.String.pipe(Schema.brand("CanonicalJson"));
    // @ts-expect-error external Schema.brand("CanonicalJson") cannot forge CanonicalJson
    const forgedCanonical: CanonicalJson = Schema.decodeUnknownSync(forged)("not json {");
    type Plain = Pick<
      CompiledSpec,
      "spec" | "canonical" | "casesCanonical" | "rosterCanonical" | "version"
    >;
    const isPlain: Plain extends CompiledSpec ? true : false = false;
    const checks = [isPlain, typeof badCanonical, typeof forgedCanonical];
    expect(checks).toEqual([false, "string", "string"]);
    const banned = [
      "CanonicalJsonSchema",
      "IDENTIFIER_PATTERN",
      "actionDecl",
      "canonicalJcs",
      "GUILD_ROLE_NAMES",
      "resolvePinnedTelarDesignDir",
    ];
    expect(banned.some((k) => k in p)).toBe(false);
    expect(p.compileSpec(base).canonical).toContain('"format":"telar.spec/1"');
  });

  it("lowers AckDecl and protocol.acks overrides cleanly without emitting schemas.ack", () => {
    expect(p.lowerAckDecl(NO_ACK)).toEqual({ kind: "none" });
    const answerAck: AckDecl = {
      kind: "answer",
      shape: "ack",
      within: durationMs(60_000),
      onMiss: defaultMissPolicy("chief-of-staff"),
    };
    expect(p.lowerAckDecl(answerAck)).toEqual({
      kind: "answer",
      shape: "ack",
      within: 60_000,
      onMiss: [
        { kind: "redeliver" },
        {
          kind: "open",
          protocol: "missed-ack",
          forRole: "chief-of-staff",
          dataMap: {
            message: { $message: "id" },
            messageKind: { $message: "kind" },
            toRole: { $message: "toRole" },
          },
        },
      ],
    });
    const readOverride = p.lowerAckDecl({
      kind: "read",
      within: durationMs(10_000),
      onMiss: [
        {
          _tag: "Open",
          protocol: "missed-ack",
          forRole: "lead",
          dataMap: {
            message: { $message: "id" },
            case: { $message: "case" },
            tag: { $literal: "urgent" },
          },
        },
      ],
    });
    expect(readOverride).toEqual({
      kind: "read",
      within: 10_000,
      onMiss: [
        {
          kind: "open",
          protocol: "missed-ack",
          forRole: "lead",
          dataMap: {
            message: { $message: "id" },
            case: { $message: "case" },
            tag: { $literal: "urgent" },
          },
        },
      ],
    });
    const customAck = p.lowerAckDecl({
      kind: "answer",
      shape: schemaRef("custom-ack"),
      within: durationMs(5_000),
      onMiss: [{ _tag: "Redeliver" }],
    });
    expect(customAck).toEqual({
      kind: "answer",
      shape: "custom-ack",
      within: 5_000,
      onMiss: [{ kind: "redeliver" }],
    });
    expect(() =>
      p.lowerAckDecl({
        kind: "read",
        within: durationMs(1_000),
        onMiss: [
          {
            _tag: "Open",
            protocol: "missed-ack",
            forRole: "lead",
            dataMap: { bad: { $literal: Number.NaN } },
          },
        ],
      }),
    ).toThrow(TypeError);

    const protoLiteral: unknown = JSON.parse(
      '{"__proto__":"ordinary label","note":"ok","nested":{"__proto__":"inner"}}',
    );
    const protoAck = p.lowerAckDecl({
      kind: "read",
      within: durationMs(1),
      onMiss: [
        {
          _tag: "Open",
          protocol: "followup",
          forRole: "chief-of-staff",
          dataMap: { details: { $literal: protoLiteral } },
        },
      ],
    });
    expect(protoAck.kind).toBe("read");
    if (protoAck.kind === "read" && protoAck.onMiss[0].kind === "open") {
      const details = protoAck.onMiss[0].dataMap["details"];
      expect(details).toBeDefined();
      if (details !== undefined && "$literal" in details) {
        expect(JSON.stringify(details.$literal)).toBe(JSON.stringify(protoLiteral));
        expect(
          typeof details.$literal === "object" &&
            details.$literal !== null &&
            Object.hasOwn(details.$literal, "__proto__"),
        ).toBe(true);
      }
    }

    const base = baseSpec();
    const releaseProto = base.protocols["release"];
    expect(releaseProto).toBeDefined();
    if (releaseProto === undefined) return;
    const withAcks = p.defineSpec({
      ...base,
      schemas: { ...base.schemas, note: ver },
      messages: {
        ping: p.messageDecl({
          payload: p.schemaName("note"),
          template: "{{version}}",
          ack: p.lowerAckDecl({
            kind: "answer",
            shape: "ack",
            within: durationMs(1_000),
            onMiss: [{ _tag: "Redeliver" }],
          }),
        }),
      },
      protocols: {
        ...base.protocols,
        release: {
          ...releaseProto,
          acks: {
            ping: p.lowerAckDecl({
              kind: "read",
              within: durationMs(2_000),
              onMiss: [{ _tag: "Redeliver" }],
            }),
          },
        },
      },
    });
    expect(Object.hasOwn(withAcks.schemas, "ack")).toBe(false);
    expect(withAcks.protocols["release"]?.acks?.["ping"]).toMatchObject({
      kind: "read",
      within: 2_000,
    });

    const leadMissed = p.missedAckProtocol(p.compileMissedAckFields(), [
      p.lowerAckDecl({
        kind: "read",
        within: durationMs(1_000),
        onMiss: defaultMissPolicy("lead"),
      }),
    ]);
    const handleStep = leadMissed.steps.find((s) => s.name === "handle");
    expect(handleStep?.needs).toEqual([
      { kind: "answer", roles: ["lead"], shape: "missed-ack-answer" },
    ]);
    expect(() => p.missedAckProtocol(p.compileMissedAckFields(), [p.lowerAckDecl(NO_ACK)])).toThrow(
      /missed-ack/,
    );
  });
});
