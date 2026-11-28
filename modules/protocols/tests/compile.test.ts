import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as p from "../index.ts";
import type { CanonicalJson, CompiledSpec, TelarSpecV1, TypeSchema } from "../index.ts";

const versionStruct: TypeSchema = p.structSchema({
  version: { schema: p.stringSchema({ brand: "ReleaseVersion", nonEmpty: true }) },
});
const [owner, boarded, verified, released] = [
  p.roleName("owner"),
  p.stateName("boarded"),
  p.stateName("verified"),
  p.stateName("released"),
];
const [ciGreen, healthOk] = [p.checkId("release.ci-green"), p.checkId("release.health-ok")];
const versionArgs = { version: p.fieldArg("version") };

function baseReleaseSpec(overrides?: {
  readonly extraSteps?: readonly ReturnType<typeof p.stepDecl>[];
  readonly roster?: TelarSpecV1["roster"];
}): TelarSpecV1 {
  return p.defineSpec({
    name: p.specName("check-gated-release"),
    governedBy: p.className("spec-change"),
    schemas: {
      "release-data": versionStruct,
      "ci-input": versionStruct,
      "health-input": versionStruct,
    },
    classes: { "spec-change": p.classDecl({ authorizedRoles: [owner] }) },
    roles: { owner: p.viewPolicy("all") },
    checks: {
      "release.ci-green": p.checkDecl(p.schemaName("ci-input")),
      "release.health-ok": p.checkDecl(p.schemaName("health-input")),
    },
    root: p.protocolName("release"),
    protocols: {
      release: p.protocolDecl({
        states: [boarded, verified, released],
        start: boarded,
        final: [released],
        data: p.schemaName("release-data"),
        steps: [
          p.stepDecl({
            name: p.stepName("verify-ci"),
            from: boarded,
            to: verified,
            needs: [p.checkNeed(ciGreen, versionArgs)],
          }),
          p.stepDecl({
            name: p.stepName("verify-health"),
            from: verified,
            to: released,
            needs: [p.checkNeed(healthOk, versionArgs)],
          }),
          ...(overrides?.extraSteps ?? []),
        ],
      }),
    },
    roster:
      overrides?.roster ??
      p.rosterDecl({
        seating: { owner: { provider: "provider-a", model: "model-v1", effort: "medium" } },
        caps: { "account-a": p.rosterCap(0.9) },
      }),
  });
}

function reopenStep(max: number): ReturnType<typeof p.stepDecl> {
  return p.stepDecl({
    name: p.stepName("reopen-verification"),
    from: verified,
    to: boarded,
    needs: [p.checkNeed(ciGreen, versionArgs)],
    bound: { max: p.positiveInt(max), onLimit: owner },
    optional: true,
  });
}

function sparseArray(length: number): number[] {
  const arr: number[] = [];
  arr.length = length;
  return arr;
}

describe("canonicalJcs (RFC 8785)", () => {
  it("matches all t2-spec-vectors jcsByteVectors and UTF-16 key order", () => {
    expect(p.canonicalJcs({ b: "Revisión — café 日本語", a: '"q" \\s\n\t\u001f' })).toBe(
      '{"a":"\\"q\\" \\\\s\\n\\t\\u001f","b":"Revisión — café 日本語"}',
    );
    expect(
      p.canonicalJcs({
        tiny: 1e-7,
        small: 0.000001,
        huge: 1e21,
        whole: 42,
        negZero: -0,
        frac: 0.75,
      }),
    ).toBe('{"frac":0.75,"huge":1e+21,"negZero":0,"small":0.000001,"tiny":1e-7,"whole":42}');
    expect(
      p.canonicalJcs(
        JSON.parse('{"negZero":-0.0,"whole":42.0,"tiny":1e-07,"huge":1E+21,"small":0.0000010}'),
      ),
    ).toBe('{"huge":1e+21,"negZero":0,"small":0.000001,"tiny":1e-7,"whole":42}');
    expect(p.canonicalJcs({ "\uE000": 1, "😀": 2 })).toBe('{"😀":2,"\uE000":1}');
  });

  it("rejects non-finite numbers, lone UTF-16 surrogates, sparse arrays, and non-plain objects", () => {
    const holey: unknown[] = [1];
    holey.length = 3;
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "\uD800",
      "\uDC00",
      "ok\uD800x",
      { "\uD800": "bad-key" },
      sparseArray(1),
      sparseArray(2),
      holey,
      new Date(0),
    ]) {
      expect(() => p.canonicalJcs(bad)).toThrow(p.CanonicalJsonError);
    }
    const base = baseReleaseSpec();
    expect(() =>
      p.compileSpec({ ...base, roster: { ...base.roster, grants: { x: sparseArray(2) } } }),
    ).toThrow(p.CanonicalJsonError);
  });
});

describe("compileSpec (cases/roster hash separation and vector parity)", () => {
  const baseRoster = "2fded0fc23ce57ce3e42b8d1ba65f1150dc9a64075b71c3dcf377f06ea3d7e1e";
  const baseCases = "fb659dcbe41290a7312273436db95ec3766923d4a587565e0ad699c360e5eaab";
  const vectors: readonly (readonly [string, TelarSpecV1, string, string, string])[] = [
    [
      "base",
      baseReleaseSpec(),
      baseCases,
      baseRoster,
      "ae037cfb620bff4d45fbd7e46caed3f43d91939bf47024496dd18d4da57365e0",
    ],
    [
      "roster-only-change",
      baseReleaseSpec({
        roster: p.rosterDecl({
          seating: { owner: { provider: "provider-a", model: "model-v2", effort: "medium" } },
          caps: { "account-a": p.rosterCap(0.75) },
        }),
      }),
      baseCases,
      "b91af22a422d7aa2f42efaefbc82bc41fe1a11f198a69b033b32e95f14be850e",
      "189ecb325f5d0c4df6fa32999cf5c50b0b90eb213ca4a289e5c9a3f8ba196771",
    ],
    [
      "bounded-loop-max-50",
      baseReleaseSpec({ extraSteps: [reopenStep(50)] }),
      "d371796aec84d8138e56e9d141c7d4eaa1b4814c3919c2dd291f72520cb73220",
      baseRoster,
      "4d232b446167dee0eab0d7f3c29fb77f060d1dab154b53ced221bf4b8dc54919",
    ],
  ];

  for (const [name, spec, casesHash, rosterHash, specHash] of vectors) {
    it(`matches exact hashes for ${name}`, () => {
      const expected = { casesHash, rosterHash, specHash };
      expect(p.compileSpec(spec).version).toEqual(expected);
      expect(p.hashSpec(spec)).toEqual(expected);
    });
  }
});

describe("branded protocol invariants", () => {
  it("rejects malformed identifiers, validator IDs, bounds, roster caps, and non-finite numbers", () => {
    for (const s of ["BadName", "bad_name"]) expect(() => p.protocolName(s)).toThrow();
    expect(() => p.checkId("a.b.c")).toThrow();
    expect(() => p.validatorId("telar.std/brief/0")).toThrow();
    for (const n of [0, 1.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => p.positiveInt(n)).toThrow();
    for (const n of [Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => p.finiteNumber(n)).toThrow();
    for (const n of [0, -0.1, 1.01, Number.NaN]) expect(() => p.rosterCap(n)).toThrow();
    for (const n of [0, -1, Number.POSITIVE_INFINITY]) expect(() => p.positiveNumber(n)).toThrow();
    expect([
      p.validatorId("telar.std/brief/1"),
      p.rosterCap(0.0001),
      p.rosterCap(1),
      p.positiveNumber(1e-7),
    ]).toEqual(["telar.std/brief/1", 0.0001, 1, 1e-7]);
    const base = baseReleaseSpec();
    expect(() =>
      p.compileSpec({
        ...base,
        // @ts-expect-error FiniteNumber is not a valid RosterCap
        roster: { ...base.roster, caps: { x: p.finiteNumber(0) } },
      }),
    ).toThrow();
    expect(() =>
      p.compileSpec({
        ...base,
        // @ts-expect-error FiniteNumber is not a valid PositiveNumber
        roster: { ...base.roster, spendCapUsd: p.finiteNumber(0) },
      }),
    ).toThrow();
  });

  it("keeps CanonicalJson and CompiledSpec opaque and hides private schemas and regexes", () => {
    const compiled = p.compileSpec(baseReleaseSpec());
    // @ts-expect-error raw string is not CanonicalJson
    const badCanonical: CanonicalJson = "{}";
    const forgedSchema = Schema.String.pipe(Schema.brand("CanonicalJson"));
    // @ts-expect-error external Schema.brand("CanonicalJson") cannot forge CanonicalJson
    const forgedCanonical: CanonicalJson = Schema.decodeUnknownSync(forgedSchema)("not json {");
    type PlainCopy = Pick<
      CompiledSpec,
      "spec" | "canonical" | "casesCanonical" | "rosterCanonical" | "version"
    >;
    const isPlainAssignableToCompiled: PlainCopy extends CompiledSpec ? true : false = false;
    expect([isPlainAssignableToCompiled, typeof badCanonical, typeof forgedCanonical]).toEqual([
      false,
      "string",
      "string",
    ]);
    expect(["CanonicalJsonSchema", "IDENTIFIER_PATTERN", "actionDecl"].some((k) => k in p)).toBe(
      false,
    );
    expect(compiled.canonical).toContain('"format":"telar.spec/1"');
  });
});
