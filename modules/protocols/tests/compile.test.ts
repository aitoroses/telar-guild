import { describe, expect, it } from "vitest";
import {
  CanonicalJsonError,
  actionDecl,
  actionId,
  booleanSchema,
  boundDecl,
  canonicalJcs,
  checkDecl,
  checkId,
  checkNeed,
  classDecl,
  className,
  compileSpec,
  defineSpec,
  fieldArg,
  finiteNumber,
  hashSpec,
  literalSchema,
  messageDecl,
  positiveInt,
  protocolDecl,
  protocolName,
  roleName,
  rosterDecl,
  schemaName,
  seatBinding,
  specName,
  stateName,
  stepDecl,
  stepName,
  stringSchema,
  structSchema,
  validatorId,
  viewPolicy,
  type CanonicalJson,
  type CompiledSpec,
  type TelarSpecV1,
  type TypeSchema,
} from "../index.ts";

const versionStruct: TypeSchema = structSchema({
  version: { schema: stringSchema({ brand: "ReleaseVersion", nonEmpty: true }) },
});

const owner = roleName("owner");
const boarded = stateName("boarded");
const verified = stateName("verified");
const released = stateName("released");
const ciGreen = checkId("release.ci-green");
const healthOk = checkId("release.health-ok");

function baseReleaseSpec(overrides?: {
  readonly extraSchemas?: Readonly<Record<string, TypeSchema>>;
  readonly extraRoles?: TelarSpecV1["roles"];
  readonly actions?: TelarSpecV1["actions"];
  readonly messages?: TelarSpecV1["messages"];
  readonly extraSteps?: readonly ReturnType<typeof stepDecl>[];
  readonly roleViews?: TelarSpecV1["protocols"][string]["roleViews"];
  readonly roster?: TelarSpecV1["roster"];
}): TelarSpecV1 {
  return defineSpec({
    name: specName("check-gated-release"),
    governedBy: className("spec-change"),
    schemas: {
      "release-data": versionStruct,
      "ci-input": versionStruct,
      "health-input": versionStruct,
      ...overrides?.extraSchemas,
    },
    classes: { "spec-change": classDecl({ authorizedRoles: [owner] }) },
    roles: { owner: viewPolicy("all"), ...overrides?.extraRoles },
    checks: {
      "release.ci-green": checkDecl(schemaName("ci-input")),
      "release.health-ok": checkDecl(schemaName("health-input")),
    },
    ...(overrides?.actions !== undefined ? { actions: overrides.actions } : {}),
    ...(overrides?.messages !== undefined ? { messages: overrides.messages } : {}),
    root: protocolName("release"),
    protocols: {
      release: protocolDecl({
        states: [boarded, verified, released],
        start: boarded,
        final: [released],
        data: schemaName("release-data"),
        ...(overrides?.roleViews !== undefined ? { roleViews: overrides.roleViews } : {}),
        steps: [
          stepDecl({
            name: stepName("verify-ci"),
            from: boarded,
            to: verified,
            needs: [checkNeed(ciGreen, { version: fieldArg("version") })],
          }),
          stepDecl({
            name: stepName("verify-health"),
            from: verified,
            to: released,
            needs: [checkNeed(healthOk, { version: fieldArg("version") })],
          }),
          ...(overrides?.extraSteps ?? []),
        ],
      }),
    },
    roster:
      overrides?.roster ??
      rosterDecl({
        seating: {
          owner: seatBinding({ provider: "provider-a", model: "model-v1", effort: "medium" }),
        },
        caps: { "account-a": finiteNumber(0.9) },
      }),
  });
}

function reopenStep(max: number): ReturnType<typeof stepDecl> {
  return stepDecl({
    name: stepName("reopen-verification"),
    from: verified,
    to: boarded,
    needs: [checkNeed(ciGreen, { version: fieldArg("version") })],
    bound: boundDecl({ max: positiveInt(max), onLimit: owner }),
    optional: true,
  });
}

describe("canonicalJcs (RFC 8785)", () => {
  it("matches all t2-spec-vectors jcsByteVectors byte-for-byte", () => {
    expect(canonicalJcs({ b: "Revisión — café 日本語", a: '"q" \\s\n\t\u001f' })).toBe(
      '{"a":"\\"q\\" \\\\s\\n\\t\\u001f","b":"Revisión — café 日本語"}',
    );
    expect(
      canonicalJcs({ tiny: 1e-7, small: 0.000001, huge: 1e21, whole: 42, negZero: -0, frac: 0.75 }),
    ).toBe('{"frac":0.75,"huge":1e+21,"negZero":0,"small":0.000001,"tiny":1e-7,"whole":42}');
    const rawParsed: unknown = JSON.parse(
      '{"negZero":-0.0,"whole":42.0,"tiny":1e-07,"huge":1E+21,"small":0.0000010}',
    );
    expect(canonicalJcs(rawParsed)).toBe(
      '{"huge":1e+21,"negZero":0,"small":0.000001,"tiny":1e-7,"whole":42}',
    );
  });

  it("sorts keys by UTF-16 code units and preserves valid astral surrogate pairs", () => {
    expect(canonicalJcs({ "\uE000": 1, "😀": 2 })).toBe('{"😀":2,"\uE000":1}');
  });

  it("rejects non-finite numbers and lone UTF-16 surrogates", () => {
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "\uD800",
      "\uDC00",
      "ok\uD800x",
      { "\uD800": "bad-key" },
    ]) {
      expect(() => canonicalJcs(bad)).toThrow(CanonicalJsonError);
    }
  });
});

describe("compileSpec (t2-spec-vectors 7-vector hash parity)", () => {
  const baseRosterHash = "2fded0fc23ce57ce3e42b8d1ba65f1150dc9a64075b71c3dcf377f06ea3d7e1e";
  const baseCasesHash = "fb659dcbe41290a7312273436db95ec3766923d4a587565e0ad699c360e5eaab";
  const vectors: readonly {
    readonly name: string;
    readonly spec: TelarSpecV1;
    readonly expected: {
      readonly casesHash: string;
      readonly rosterHash: string;
      readonly specHash: string;
    };
  }[] = [
    {
      name: "base",
      spec: baseReleaseSpec(),
      expected: {
        casesHash: baseCasesHash,
        rosterHash: baseRosterHash,
        specHash: "ae037cfb620bff4d45fbd7e46caed3f43d91939bf47024496dd18d4da57365e0",
      },
    },
    {
      name: "roster-only-change",
      spec: baseReleaseSpec({
        roster: rosterDecl({
          seating: {
            owner: seatBinding({ provider: "provider-a", model: "model-v2", effort: "medium" }),
          },
          caps: { "account-a": finiteNumber(0.75) },
        }),
      }),
      expected: {
        casesHash: baseCasesHash,
        rosterHash: "b91af22a422d7aa2f42efaefbc82bc41fe1a11f198a69b033b32e95f14be850e",
        specHash: "189ecb325f5d0c4df6fa32999cf5c50b0b90eb213ca4a289e5c9a3f8ba196771",
      },
    },
    {
      name: "bounded-loop-max-50",
      spec: baseReleaseSpec({ extraSteps: [reopenStep(50)] }),
      expected: {
        casesHash: "d371796aec84d8138e56e9d141c7d4eaa1b4814c3919c2dd291f72520cb73220",
        rosterHash: baseRosterHash,
        specHash: "4d232b446167dee0eab0d7f3c29fb77f060d1dab154b53ced221bf4b8dc54919",
      },
    },
    {
      name: "bounded-loop-max-10",
      spec: baseReleaseSpec({ extraSteps: [reopenStep(10)] }),
      expected: {
        casesHash: "3ac4f703adb6539cc8e9bf8220aaa64f8beb2846401c1136e0af428fb4369829",
        rosterHash: baseRosterHash,
        specHash: "df617bc6ac46d24e238506365fb2ba45a46a2cbfeeddb4ee66d33f217d50e496",
      },
    },
    {
      name: "non-ascii-and-escapes",
      spec: baseReleaseSpec({
        extraSchemas: {
          "note-payload": structSchema({
            label: { schema: literalSchema('Revisión — café 日本語 "q" \\s\n\t\u001f') },
          }),
        },
        messages: {
          "release-note": messageDecl({
            payload: schemaName("note-payload"),
            template: "Nota — {{label}}",
          }),
        },
      }),
      expected: {
        casesHash: "aee5ca897372220eddf3e219f86127cd4c488faf71397e4360926a57fab1ccee",
        rosterHash: baseRosterHash,
        specHash: "0eadd39164745384ad7528dd68dc0898ab36e0dd58129e33c4a06cfe305c06b9",
      },
    },
    {
      name: "numeric-jcs-edges",
      spec: baseReleaseSpec({
        extraSchemas: {
          "numeric-edges": structSchema({
            tiny: { schema: literalSchema(finiteNumber(1e-7)) },
            huge: { schema: literalSchema(finiteNumber(1e21)) },
            zero: { schema: literalSchema(finiteNumber(0)) },
            whole: { schema: literalSchema(finiteNumber(42)) },
          }),
        },
        roster: rosterDecl({
          seating: {
            owner: seatBinding({ provider: "provider-a", model: "model-v1", effort: "medium" }),
          },
          caps: { "account-a": finiteNumber(0.75) },
          spendCapUsd: finiteNumber(1e-7),
        }),
      }),
      expected: {
        casesHash: "41681323512daf1a0292ae6a4429f328172c933fd168d662e27c8a49be7da67f",
        rosterHash: "821ef1414cd6e14a7c079ba8f3a5fb58dfd1e9992ee772e82eacb06a20f9c592",
        specHash: "3f45571ae037729863ed83c8412166def208b0dd5bbdc44f3400d86e021fff3b",
      },
    },
    {
      name: "action-with-revert-and-role-views",
      spec: baseReleaseSpec({
        extraSchemas: { "action-out": structSchema({ deployed: { schema: booleanSchema() } }) },
        extraRoles: { reviewer: viewPolicy("lineage") },
        actions: {
          "release.deploy": actionDecl({
            input: schemaName("ci-input"),
            output: schemaName("action-out"),
            class: className("spec-change"),
            revert: actionId("release.rollback"),
            release: actionId("release.cleanup"),
            reversible: true,
          }),
          "release.rollback": actionDecl({
            input: schemaName("ci-input"),
            output: schemaName("action-out"),
          }),
          "release.cleanup": actionDecl({
            input: schemaName("ci-input"),
            output: schemaName("action-out"),
          }),
        },
        roleViews: { reviewer: viewPolicy("blind") },
      }),
      expected: {
        casesHash: "8e3c79e08b5ba86c8ddd2960f63bcc361e200de4f872d1f3e9bb8cb170aeed6e",
        rosterHash: baseRosterHash,
        specHash: "c6697611dee54b76cf91580d6690644fde5e067858a165109a3b5671c546a42b",
      },
    },
  ];

  for (const vector of vectors) {
    it(`matches exact hashes for ${vector.name}`, () => {
      const compiled = compileSpec(vector.spec);
      expect(compiled.version).toEqual(vector.expected);
      expect(hashSpec(vector.spec)).toEqual(vector.expected);
    });
  }
});

describe("branded protocol invariants", () => {
  it("rejects malformed identifiers, validator IDs, bounds, and non-finite numbers", () => {
    expect(() => protocolName("BadName")).toThrow();
    expect(() => protocolName("bad_name")).toThrow();
    expect(() => checkId("a.b.c")).toThrow();
    expect(() => validatorId("telar.std/brief/0")).toThrow();
    expect(validatorId("telar.std/brief/1")).toBe("telar.std/brief/1");
    expect(() => positiveInt(0)).toThrow();
    expect(() => positiveInt(1.5)).toThrow();
    expect(() => positiveInt(Number.MAX_SAFE_INTEGER + 1)).toThrow();
    expect(() => finiteNumber(Number.NaN)).toThrow();
    expect(() => finiteNumber(Number.POSITIVE_INFINITY)).toThrow();
  });

  it("keeps CanonicalJson and CompiledSpec opaque against raw forgery", () => {
    const compiled = compileSpec(baseReleaseSpec());
    // @ts-expect-error raw string is not CanonicalJson
    const badCanonical: CanonicalJson = "{}";
    type PlainCopy = {
      readonly spec: TelarSpecV1;
      readonly canonical: CanonicalJson;
      readonly casesCanonical: CanonicalJson;
      readonly rosterCanonical: CanonicalJson;
      readonly version: CompiledSpec["version"];
    };
    const isPlainAssignableToCompiled: PlainCopy extends CompiledSpec ? true : false = false;
    expect(isPlainAssignableToCompiled).toBe(false);
    expect(typeof badCanonical).toBe("string");
    expect(compiled.canonical).toContain('"format":"telar.spec/1"');
  });
});
