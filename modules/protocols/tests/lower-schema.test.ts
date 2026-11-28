import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as m from "../../messages/index.ts";
import * as p from "../index.ts";

describe("lowerEffectSchema", () => {
  it("lowers every T5 schema with exclusiveMin, validator, nested-union flattening, and Ref emission", () => {
    const refs = new Map<Schema.Top, p.SchemaName>([
      [m.StdTypedRefSchema, p.schemaName("typed-ref")],
      [m.StdBriefSchema, p.schemaName("std-brief")],
      [m.NonReservedOperationSchema, p.schemaName("non-reserved-op")],
      [m.ApproveSpendOpSchema, p.schemaName("approve-spend-op")],
      [m.GrantCredentialOpSchema, p.schemaName("grant-credential-op")],
      [m.SendExternalMessageOpSchema, p.schemaName("send-external-message-op")],
      [m.RemoveContractOpSchema, p.schemaName("remove-contract-op")],
      [m.PendingOperationSchema, p.schemaName("pending-op")],
      [m.RecordedDecisionSchema, p.schemaName("recorded-decision")],
    ]);

    const briefLowered = p.lowerEffectSchema(m.BriefSchema, { refs });
    expect(briefLowered).toMatchObject({
      kind: "struct",
      validator: "telar.std/brief/2",
      fields: {
        headline: {
          schema: {
            kind: "string",
            nonEmpty: true,
            maxLength: 80,
            description: "What happened, in one line",
            audience: "person",
          },
        },
        context: {
          schema: {
            kind: "string",
            nonEmpty: true,
            maxLength: 600,
            audience: "person",
          },
        },
        ask: {
          schema: {
            kind: "string",
            nonEmpty: true,
            maxLength: 140,
            audience: "person",
          },
        },
        options: { schema: { kind: "array", nonEmpty: true } },
        evidence: { schema: { kind: "array", item: { kind: "ref", schema: "typed-ref" } } },
        urgency: { schema: { kind: "enum", values: ["low", "normal", "blocking"] } },
      },
    });

    const spendLowered = p.lowerEffectSchema(m.ApproveSpendOpSchema, { refs });
    expect(spendLowered).toEqual({
      kind: "struct",
      description: "Reserved money spend authorization",
      audience: "agent",
      fields: {
        _tag: { schema: { kind: "literal", value: "ApproveSpend" } },
        budgetRef: {
          schema: {
            kind: "string",
            nonEmpty: true,
            description: "Budget reference to charge",
            examples: ["infra-q4"],
            audience: "agent",
          },
        },
        maxUsd: {
          schema: {
            kind: "number",
            exclusiveMin: 0,
            description: "Maximum spend authorized in USD",
            examples: [500],
            audience: "agent",
          },
        },
      },
    });

    const pendingLowered = p.lowerEffectSchema(m.PendingOperationSchema, { refs });
    expect(pendingLowered.kind).toBe("union");
    if (pendingLowered.kind === "union") {
      expect(pendingLowered.tag).toBe("_tag");
      expect(Object.keys(pendingLowered.variants).toSorted()).toEqual([
        "AcceptScope",
        "ApproveSpend",
        "GrantCredential",
        "RemoveContract",
        "ScheduleWindow",
        "SendExternalMessage",
        "SetPriority",
      ]);
      expect(pendingLowered.variants["ApproveSpend"]).toEqual({
        kind: "struct",
        description: "Reserved money spend authorization",
        audience: "agent",
        fields: {
          budgetRef: {
            schema: {
              kind: "string",
              nonEmpty: true,
              description: "Budget reference to charge",
              examples: ["infra-q4"],
              audience: "agent",
            },
          },
          maxUsd: {
            schema: {
              kind: "number",
              exclusiveMin: 0,
              description: "Maximum spend authorized in USD",
              examples: [500],
              audience: "agent",
            },
          },
        },
      });
    }

    const schemas: Record<string, p.TypeSchema> = {
      "typed-ref": p.lowerEffectSchema(m.StdTypedRefSchema, { refs }),
      "std-brief": briefLowered,
      "decision-class": p.lowerEffectSchema(m.DecisionClassSchema, { refs }),
      "non-reserved-op": p.lowerEffectSchema(m.NonReservedOperationSchema, { refs }),
      "approve-spend-op": spendLowered,
      "grant-credential-op": p.lowerEffectSchema(m.GrantCredentialOpSchema, { refs }),
      "send-external-message-op": p.lowerEffectSchema(m.SendExternalMessageOpSchema, { refs }),
      "remove-contract-op": p.lowerEffectSchema(m.RemoveContractOpSchema, { refs }),
      "pending-op": pendingLowered,
      "recorded-decision": p.lowerEffectSchema(m.RecordedDecisionSchema, { refs }),
      "talking-answer": p.lowerEffectSchema(m.TalkingAnswerSchema, { refs }),
      "waiting-on-you-answer": p.lowerEffectSchema(m.WaitingOnYouAnswerSchema, { refs }),
      "reopen-request": p.lowerEffectSchema(m.ReopenRequestSchema, { refs }),
      "bound-res-check": p.lowerEffectSchema(m.BoundResolutionSchema, { refs }),
      "outcome-answer": p.lowerEffectSchema(m.OutcomeAnswerSchema, { refs }),
      "ask-brief-payload": p.lowerEffectSchema(m.AskBriefPayloadSchema, { refs }),
    };

    const compiled = p.compileSpec(
      p.defineSpec({
        name: p.specName("lower-test"),
        governedBy: p.className("ops"),
        schemas,
        classes: { ops: p.classDecl({ authorizedRoles: [p.roleName("actor")] }) },
        roles: { actor: p.viewPolicy("all") },
        root: p.protocolName("demo"),
        protocols: {
          demo: p.protocolDecl({
            states: [p.stateName("open"), p.stateName("done")],
            start: p.stateName("open"),
            final: [p.stateName("done")],
            data: p.schemaName("typed-ref"),
            steps: [
              p.stepDecl({
                name: p.stepName("finish"),
                from: p.stateName("open"),
                to: p.stateName("done"),
              }),
            ],
          }),
        },
        roster: p.rosterDecl({
          seating: { actor: { provider: "provider-a", model: "model-v1", effort: "medium" } },
          caps: { "account-a": p.rosterCap(0.9) },
        }),
      }),
    );
    expect(compiled.version.casesHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lowers brands at every level, tightest repeated bounds, optional primitive/enum refs, and rejects unsupported schemas", () => {
    const OrderId = Schema.NonEmptyString.pipe(Schema.brand("OrderId"));
    const Count = Schema.Int.pipe(Schema.brand("Count"));
    const Flag = Schema.Boolean.pipe(Schema.brand("Flag"));
    const Status = Schema.Literals(["open", "closed"]);
    const idSchema = { kind: "string", brand: "OrderId", nonEmpty: true };
    expect(p.lowerEffectSchema(OrderId)).toEqual(idSchema);
    expect(p.lowerEffectSchema(Schema.Array(OrderId))).toEqual({ kind: "array", item: idSchema });

    const NestedBrands = Schema.Struct({
      id: OrderId,
      optId: Schema.optionalKey(OrderId),
      ids: Schema.Array(OrderId),
      counts: Schema.NonEmptyArray(Count),
      choice: Schema.Union([
        Schema.TaggedStruct("ById", { id: OrderId }),
        Schema.TaggedStruct("ByFlag", { flag: Flag }),
      ]),
    });
    expect(p.lowerEffectSchema(NestedBrands)).toEqual({
      kind: "struct",
      fields: {
        id: { schema: idSchema },
        optId: { schema: idSchema, optional: true },
        ids: { schema: { kind: "array", item: idSchema } },
        counts: {
          schema: {
            kind: "array",
            nonEmpty: true,
            item: { kind: "number", brand: "Count", integer: true },
          },
        },
        choice: {
          schema: {
            kind: "union",
            tag: "_tag",
            variants: {
              ById: { kind: "struct", fields: { id: { schema: idSchema } } },
              ByFlag: {
                kind: "struct",
                fields: { flag: { schema: { kind: "boolean", brand: "Flag" } } },
              },
            },
          },
        },
      },
    });

    const Box = Schema.Struct({ x: Schema.NonEmptyString });
    const refMap = new Map<Schema.Top, p.SchemaName>([
      [OrderId, p.schemaName("order-id")],
      [Status, p.schemaName("status")],
      [Schema.Finite, p.schemaName("finite-number")],
      [Box, p.schemaName("box")],
    ]);
    expect(
      p.lowerEffectSchema(
        Schema.Struct({
          optId: Schema.optionalKey(OrderId),
          optStatus: Schema.optionalKey(Status),
          optFinite: Schema.optionalKey(Schema.Finite),
          brandedFinite: Schema.Finite.pipe(Schema.brand("Amount")),
          optBrandedFinite: Schema.optionalKey(Schema.Finite.pipe(Schema.brand("Amount"))),
          plain: Schema.NonEmptyString,
        }),
        { refs: refMap },
      ),
    ).toEqual({
      kind: "struct",
      fields: {
        optId: { schema: { kind: "ref", schema: "order-id" }, optional: true },
        optStatus: { schema: { kind: "ref", schema: "status" }, optional: true },
        optFinite: { schema: { kind: "ref", schema: "finite-number" }, optional: true },
        brandedFinite: { schema: { kind: "number", brand: "Amount" } },
        optBrandedFinite: { schema: { kind: "number", brand: "Amount" }, optional: true },
        plain: { schema: { kind: "string", nonEmpty: true } },
      },
    });
    for (const s of [
      Schema.Struct({
        maxUsd: Schema.optionalKey(Schema.NumberFromString.pipe(Schema.decodeTo(Schema.Finite))),
      }),
      Schema.Struct({ refined: Schema.Finite.pipe(Schema.refine((n): n is number => n > 0)) }),
      Schema.Struct({
        rest: Schema.StructWithRest(Box, [Schema.Record(Schema.String, Schema.String)]),
      }),
    ]) {
      expect(() => p.lowerEffectSchema(s, { refs: refMap })).toThrow(p.LowerSchemaError);
    }

    const tight1 = Schema.Int.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(5), Schema.isGreaterThanOrEqualTo(1)),
      Schema.check(Schema.isLessThanOrEqualTo(50), Schema.isLessThanOrEqualTo(100)),
      Schema.check(Schema.isGreaterThan(10), Schema.isGreaterThan(0)),
      Schema.check(Schema.isLessThan(40), Schema.isLessThan(90)),
    );
    const tight2 = Schema.Int.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(1), Schema.isGreaterThanOrEqualTo(5)),
      Schema.check(Schema.isLessThanOrEqualTo(100), Schema.isLessThanOrEqualTo(50)),
      Schema.check(Schema.isGreaterThan(0), Schema.isGreaterThan(10)),
      Schema.check(Schema.isLessThan(90), Schema.isLessThan(40)),
    );
    for (const s of [tight1, tight2]) {
      expect(p.lowerEffectSchema(s)).toEqual({
        kind: "number",
        integer: true,
        min: 5,
        max: 50,
        exclusiveMin: 10,
        exclusiveMax: 40,
      });
    }

    const unsupported: readonly Schema.Top[] = [
      Schema.Number,
      Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z]+$/))),
      Schema.String.pipe(Schema.check(Schema.isMaxLength(0))),
      Schema.Finite.pipe(Schema.check(Schema.isMultipleOf(2))),
      Schema.Struct({ x: Schema.NonEmptyString }).pipe(
        Schema.check(Schema.makeFilter(() => true, { identifier: "Unannotated" })),
      ),
      Schema.Struct({ x: Schema.NonEmptyString }).pipe(
        Schema.check(
          Schema.makeFilter(() => true, { identifier: "BadVal", telarValidator: "not-valid" }),
        ),
      ),
      Schema.Record(Schema.String, Schema.NonEmptyString),
      Schema.Tuple([Schema.NonEmptyString, Schema.Boolean]),
      Schema.Union([
        Schema.TaggedStruct("Dup", { a: Schema.NonEmptyString }),
        Schema.TaggedStruct("Dup", { b: Schema.NonEmptyString }),
      ]),
      Schema.Union([Schema.Struct({ a: Schema.NonEmptyString }), Schema.Boolean]),
      Schema.Unknown,
    ];
    for (const s of unsupported) expect(() => p.lowerEffectSchema(s)).toThrow(p.LowerSchemaError);
  });

  it("lowers maxLength, string validator, annotations, and enforces message-payload audience", () => {
    const prose = m
      .personText(120, "Reason shown to the reader")
      .pipe(
        Schema.annotate({ examples: [Schema.decodeUnknownSync(m.PersonText)("Unblocks launch")] }),
      );
    expect(p.lowerEffectSchema(prose)).toEqual({
      kind: "string",
      brand: "PersonText",
      nonEmpty: true,
      maxLength: 120,
      validator: "telar.std/prose/1",
      description: "Reason shown to the reader",
      examples: ["Unblocks launch"],
      audience: "person",
    });

    const tightStr = Schema.NonEmptyString.pipe(
      Schema.check(Schema.isMaxLength(200), Schema.isMaxLength(80)),
      Schema.annotate({ telarAudience: "agent", description: "Compact id" }),
    );
    expect(p.lowerEffectSchema(tightStr)).toEqual({
      kind: "string",
      nonEmpty: true,
      maxLength: 80,
      description: "Compact id",
      audience: "agent",
    });
    expect(
      p.lowerEffectSchema(
        Schema.Boolean.pipe(
          Schema.annotate({ description: "Ready flag", examples: [true], telarAudience: "agent" }),
        ),
      ),
    ).toEqual({ kind: "boolean", description: "Ready flag", examples: [true], audience: "agent" });

    const annotatedMsg = Schema.Struct({
      body: m.PersonText,
      refId: Schema.NonEmptyString.pipe(Schema.annotate({ telarAudience: "agent" })),
    });
    expect(() => p.lowerEffectSchema(annotatedMsg, { requireStringAudience: true })).not.toThrow();

    for (const bad of [
      Schema.String.pipe(Schema.annotate({ telarAudience: "everyone" })),
      Schema.Boolean.pipe(Schema.annotate({ telarValidator: "telar.std/prose/1" })),
      Schema.String.pipe(Schema.check(Schema.makeFilter(() => true, { identifier: "Custom" }))),
    ]) {
      expect(() => p.lowerEffectSchema(bad)).toThrow(p.LowerSchemaError);
    }
    expect(() =>
      p.lowerEffectSchema(Schema.Struct({ body: Schema.NonEmptyString }), {
        requireStringAudience: true,
      }),
    ).toThrow(p.LowerSchemaError);
    expect(() =>
      p.assertMessagePayloadAudience(
        {
          leaf: { kind: "string", nonEmpty: true },
          msg: {
            kind: "struct",
            fields: { body: { schema: { kind: "ref", schema: p.schemaName("leaf") } } },
          },
        },
        p.schemaName("msg"),
      ),
    ).toThrow(p.LowerSchemaError);
  });
});
