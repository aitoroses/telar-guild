import * as Schema from "effect/Schema";
import {
  BreakReadingSchema,
  EngineeringText,
  FindingSchema,
  Head,
  ProofReadingSchema,
  ProofWrittenSchema,
  ShapeReadingSchema,
  StdTypedRefSchema,
  TestFindingSchema,
} from "../../messages/index.ts";
import * as B from "./builder.ts";
import { compareStringNeed } from "./compare.ts";
import {
  compileProtocolFieldTable,
  fieldOfSchema,
  type CaseHeadField,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import { lowerEffectSchema, type LowerSchemaOptions } from "./lower-schema.ts";
import { guildRoleName } from "./roles.ts";
import type { EffectDecl, ProtocolDecl, SchemaName, StepDecl, TypeSchema } from "./types.ts";

const NE = Schema.NonEmptyString;
const THEN = "then" as const;

export const ReaderRoleSchema: Schema.Literals<readonly ["architect", "verifier", "reviewer"]> =
  Schema.Literals(["architect", "verifier", "reviewer"]);
export type ReaderRole = typeof ReaderRoleSchema.Type;

export const PROOF_FIELD_TABLE: ProtocolFieldTable = Object.freeze({
  project: { owner: "caller", schema: NE },
  title: { owner: "caller", schema: NE },
  doneWhen: { owner: "caller", schema: NE },
  subtraction: { owner: "caller", schema: EngineeringText },
  scenarios: {
    owner: "engine",
    schema: Schema.NonEmptyArray(StdTypedRefSchema),
    optional: true,
    allowFromParentEffect: false,
  },
});

export const READING_FIELD_TABLE: ProtocolFieldTable = Object.freeze({
  reader: { owner: "caller", schema: ReaderRoleSchema },
  round: { owner: "caller", schema: NE },
  head: { owner: "caller", schema: Head, optional: true },
  findings: {
    owner: "engine",
    schema: Schema.Array(FindingSchema),
    default: [],
    allowFromParentEffect: false,
  },
  ran: {
    owner: "engine",
    schema: Schema.NonEmptyArray(StdTypedRefSchema),
    optional: true,
    allowFromParentEffect: false,
  },
  testFindings: {
    owner: "engine",
    schema: Schema.Array(TestFindingSchema),
    optional: true,
    allowFromParentEffect: false,
  },
});

export const READING_HEAD_FIELD: CaseHeadField | undefined = fieldOfSchema(
  READING_FIELD_TABLE,
  Head,
);

export interface CompiledReadingSchemas {
  readonly proofFields: CompiledProtocolFields;
  readonly readingFields: CompiledProtocolFields;
  readonly schemas: Readonly<Record<string, TypeSchema>>;
}

export function compileReadingSchemas(options?: LowerSchemaOptions): CompiledReadingSchemas {
  const refs = new Map<Schema.Top, SchemaName>(options?.refs ?? []);
  const named: readonly (readonly [string, Schema.Top])[] = [
    ["finding", FindingSchema],
    ["test-finding", TestFindingSchema],
  ];
  for (const [k, s] of named) {
    if (!refs.has(s)) refs.set(s, B.schemaName(k));
  }
  const lowerOpts: LowerSchemaOptions = { refs };
  const proofFields = compileProtocolFieldTable(PROOF_FIELD_TABLE, lowerOpts);
  const readingFields = compileProtocolFieldTable(READING_FIELD_TABLE, lowerOpts);
  const schemas: Record<string, TypeSchema> = {
    "proof-open-data": proofFields.openData,
    "proof-data": proofFields.data,
    "reading-open-data": readingFields.openData,
    "reading-data": readingFields.data,
    "proof-written": lowerEffectSchema(ProofWrittenSchema, lowerOpts),
    "shape-reading": lowerEffectSchema(ShapeReadingSchema, lowerOpts),
    "proof-reading": lowerEffectSchema(ProofReadingSchema, lowerOpts),
    "break-reading": lowerEffectSchema(BreakReadingSchema, lowerOpts),
  };
  for (const [k, s] of named) schemas[k] = lowerEffectSchema(s, lowerOpts);
  return { proofFields, readingFields, schemas };
}

const setFromAnswer = (field: string): EffectDecl => ({
  kind: "record-data",
  mode: "set",
  targetField: field,
  fromAnswerField: field,
});

export function proofProtocol(compiledFields: CompiledProtocolFields): ProtocolDecl {
  const [writing, written] = [B.stateName("writing"), B.stateName("written")];
  return B.protocolDecl({
    states: [writing, written],
    start: writing,
    final: [written],
    data: B.schemaName("proof-data"),
    openData: B.schemaName("proof-open-data"),
    engineManagedFields: compiledFields.engineManagedFields,
    roleViews: { architect: B.viewPolicy("blind"), verifier: B.viewPolicy("blind") },
    steps: [
      B.stepDecl({
        name: B.stepName("write-proof"),
        from: writing,
        to: written,
        needs: [B.answerNeed([guildRoleName("verifier")], B.schemaName("proof-written"))],
        [THEN]: [setFromAnswer("scenarios")],
      }),
    ],
  });
}

const READER_SPECS = [
  { role: "architect", shape: "shape-reading", extra: [] },
  { role: "verifier", shape: "proof-reading", extra: ["ran"] },
  { role: "reviewer", shape: "break-reading", extra: ["testFindings"] },
] as const;

export function readingProtocol(compiledFields: CompiledProtocolFields): ProtocolDecl {
  const [opening, ready, reopen] = [
    B.stateName("opening"),
    B.stateName("ready"),
    B.stateName("reopen"),
  ];
  const roleStates = READER_SPECS.map((s) => B.stateName(`reading-${s.role}`));
  const steps: StepDecl[] = READER_SPECS.flatMap(({ role, shape, extra }, i) => {
    const state = roleStates[i] ?? opening;
    const effects = [setFromAnswer("findings"), ...extra.map(setFromAnswer)];
    return [
      B.stepDecl({
        name: B.stepName(`assign-${role}`),
        from: opening,
        to: state,
        needs: [compareStringNeed(B.fieldArg("reader"), "eq", B.literalArg(role))],
      }),
      B.stepDecl({
        name: B.stepName(`${role}-ready`),
        from: state,
        to: ready,
        needs: [B.answerNeed([guildRoleName(role)], B.schemaName(shape), ["Ready"])],
        [THEN]: effects,
      }),
      B.stepDecl({
        name: B.stepName(`${role}-reopen`),
        from: state,
        to: reopen,
        needs: [B.answerNeed([guildRoleName(role)], B.schemaName(shape), ["Reopen"])],
        [THEN]: effects,
      }),
    ];
  });
  const [first, ...rest] = steps;
  if (first === undefined) throw new Error("readingProtocol has no steps");
  return B.protocolDecl({
    states: [opening, ready, reopen, ...roleStates],
    start: opening,
    final: [ready, reopen],
    data: B.schemaName("reading-data"),
    openData: B.schemaName("reading-open-data"),
    engineManagedFields: compiledFields.engineManagedFields,
    roleViews: {
      architect: B.viewPolicy("blind"),
      verifier: B.viewPolicy("blind"),
      reviewer: B.viewPolicy("blind"),
    },
    steps: [first, ...rest],
  });
}
