import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  ApproveSpendOpSchema,
  AskBriefPayloadSchema,
  BRIEF_VALIDATOR_ID,
  BoundResolutionSchema,
  DecisionClassSchema,
  GrantCredentialOpSchema,
  NonReservedOperationSchema,
  OutcomeAnswerSchema,
  PendingOperationSchema,
  RecordedDecisionSchema,
  RemoveContractOpSchema,
  ReopenRequestSchema,
  SendExternalMessageOpSchema,
  StdBriefSchema,
  StdTypedRefSchema,
  TalkingAnswerSchema,
  WaitingOnYouAnswerSchema,
} from "../../messages/index.ts";
import {
  LowerSchemaError,
  classDecl,
  className,
  compileSpec,
  defineSpec,
  lowerEffectSchema,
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
  viewPolicy,
  type SchemaName,
  type TypeSchema,
} from "../index.ts";

describe("lowerEffectSchema", () => {
  it("lowers every T5 schema with exclusiveMin, validator, nested-union flattening, and Ref emission", () => {
    const refs = new Map<Schema.Top, SchemaName>([
      [StdTypedRefSchema, schemaName("typed-ref")],
      [StdBriefSchema, schemaName("std-brief")],
      [NonReservedOperationSchema, schemaName("non-reserved-op")],
      [ApproveSpendOpSchema, schemaName("approve-spend-op")],
      [GrantCredentialOpSchema, schemaName("grant-credential-op")],
      [SendExternalMessageOpSchema, schemaName("send-external-message-op")],
      [RemoveContractOpSchema, schemaName("remove-contract-op")],
      [PendingOperationSchema, schemaName("pending-op")],
      [RecordedDecisionSchema, schemaName("recorded-decision")],
    ]);

    const briefLowered = lowerEffectSchema(StdBriefSchema, { refs });
    expect(briefLowered).toMatchObject({
      kind: "struct",
      validator: BRIEF_VALIDATOR_ID,
      fields: {
        options: { schema: { kind: "array", nonEmpty: true } },
        evidence: { schema: { kind: "array", item: { kind: "ref", schema: "typed-ref" } } },
        urgency: { schema: { kind: "enum", values: ["low", "normal", "blocking"] } },
      },
    });

    const spendLowered = lowerEffectSchema(ApproveSpendOpSchema, { refs });
    expect(spendLowered).toEqual({
      kind: "struct",
      fields: {
        _tag: { schema: { kind: "literal", value: "ApproveSpend" } },
        budgetRef: { schema: { kind: "string", nonEmpty: true } },
        maxUsd: { schema: { kind: "number", exclusiveMin: 0 } },
      },
    });

    const pendingLowered = lowerEffectSchema(PendingOperationSchema, { refs });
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
        fields: {
          budgetRef: { schema: { kind: "string", nonEmpty: true } },
          maxUsd: { schema: { kind: "number", exclusiveMin: 0 } },
        },
      });
    }

    const schemas: Record<string, TypeSchema> = {
      "typed-ref": lowerEffectSchema(StdTypedRefSchema, { refs }),
      "std-brief": briefLowered,
      "decision-class": lowerEffectSchema(DecisionClassSchema, { refs }),
      "non-reserved-op": lowerEffectSchema(NonReservedOperationSchema, { refs }),
      "approve-spend-op": spendLowered,
      "grant-credential-op": lowerEffectSchema(GrantCredentialOpSchema, { refs }),
      "send-external-message-op": lowerEffectSchema(SendExternalMessageOpSchema, { refs }),
      "remove-contract-op": lowerEffectSchema(RemoveContractOpSchema, { refs }),
      "pending-op": pendingLowered,
      "recorded-decision": lowerEffectSchema(RecordedDecisionSchema, { refs }),
      "talking-answer": lowerEffectSchema(TalkingAnswerSchema, { refs }),
      "waiting-on-you-answer": lowerEffectSchema(WaitingOnYouAnswerSchema, { refs }),
      "reopen-request": lowerEffectSchema(ReopenRequestSchema, { refs }),
      "bound-res-check": lowerEffectSchema(BoundResolutionSchema, { refs }),
      "outcome-answer": lowerEffectSchema(OutcomeAnswerSchema, { refs }),
      "ask-brief-payload": lowerEffectSchema(AskBriefPayloadSchema, { refs }),
    };

    const compiled = compileSpec(
      defineSpec({
        name: specName("lower-test"),
        governedBy: className("ops"),
        schemas,
        classes: { ops: classDecl({ authorizedRoles: [roleName("actor")] }) },
        roles: { actor: viewPolicy("all") },
        root: protocolName("demo"),
        protocols: {
          demo: protocolDecl({
            states: [stateName("open"), stateName("done")],
            start: stateName("open"),
            final: [stateName("done")],
            data: schemaName("typed-ref"),
            steps: [
              stepDecl({
                name: stepName("finish"),
                from: stateName("open"),
                to: stateName("done"),
              }),
            ],
          }),
        },
        roster: rosterDecl({
          seating: { actor: { provider: "provider-a", model: "model-v1", effort: "medium" } },
          caps: { "account-a": rosterCap(0.9) },
        }),
      }),
    );
    expect(compiled.version.casesHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lowers brands, inclusive/exclusive bounds, and rejects unsupported Effect schemas loudly", () => {
    const BrandedStr = Schema.String.pipe(Schema.brand("OrderId"));
    expect(lowerEffectSchema(BrandedStr)).toEqual({ kind: "string", brand: "OrderId" });
    const AnnotatedInStruct = Schema.Struct({
      id: Schema.NonEmptyString.annotate({ brand: "OrderId" }),
    });
    expect(lowerEffectSchema(AnnotatedInStruct)).toEqual({
      kind: "struct",
      fields: { id: { schema: { kind: "string", brand: "OrderId", nonEmpty: true } } },
    });

    const BoundedNum = Schema.Int.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
      Schema.check(Schema.isLessThan(100)),
    );
    expect(lowerEffectSchema(BoundedNum)).toEqual({
      kind: "number",
      integer: true,
      min: 1,
      exclusiveMax: 100,
    });

    const unsupported: readonly Schema.Top[] = [
      Schema.Number,
      Schema.String.pipe(Schema.check(Schema.isPattern(/^[a-z]+$/))),
      Schema.String.pipe(Schema.check(Schema.isMaxLength(10))),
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
    for (const s of unsupported) {
      expect(() => lowerEffectSchema(s)).toThrow(LowerSchemaError);
    }
  });
});
