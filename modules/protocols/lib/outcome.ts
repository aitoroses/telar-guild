import * as Schema from "effect/Schema";
import { RecordedDecisionSchema, type RecordedDecision } from "../../messages/index.ts";
import * as B from "./builder.ts";
import {
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import type { LowerSchemaOptions } from "./lower-schema.ts";
import { guildRoleName } from "./roles.ts";
import type { BoundDecl, PositiveInt, ProtocolDecl } from "./types.ts";

const NE = Schema.NonEmptyString;
const THEN = "then" as const;

export interface OutcomeOpenData {
  readonly project: string;
  readonly title: string;
  readonly doneWhen: string;
}

export interface OutcomeData extends OutcomeOpenData {
  readonly governingDecisions: readonly RecordedDecision[];
  readonly summary?: string;
}

export const OUTCOME_FIELD_TABLE: ProtocolFieldTable = Object.freeze({
  project: { owner: "caller", schema: NE },
  title: { owner: "caller", schema: NE },
  doneWhen: { owner: "caller", schema: NE },
  governingDecisions: {
    owner: "engine",
    schema: Schema.Array(RecordedDecisionSchema),
    default: [],
    allowFromParentEffect: true,
  },
  summary: { owner: "engine", schema: NE, optional: true, allowFromParentEffect: false },
});

const OPEN_FIELDS = { project: NE, title: NE, doneWhen: NE } as const;

export const OutcomeOpenDataSchema: Schema.Codec<OutcomeOpenData> = Schema.Struct(OPEN_FIELDS);
export const OutcomeDataSchema: Schema.Codec<OutcomeData> = Schema.Struct({
  ...OPEN_FIELDS,
  governingDecisions: Schema.Array(RecordedDecisionSchema),
  summary: Schema.optionalKey(NE),
});

export function compileOutcomeFields(options?: LowerSchemaOptions): CompiledProtocolFields {
  return compileProtocolFieldTable(OUTCOME_FIELD_TABLE, options);
}

export function outcomeProtocol(options: {
  readonly defaultMaxExchanges: PositiveInt;
  readonly projectMaxExchanges: Readonly<Record<string, PositiveInt>>;
  readonly compiledFields: CompiledProtocolFields;
}): ProtocolDecl {
  const [lead, cos] = [guildRoleName("lead"), guildRoleName("chief-of-staff")];
  const [ordered, closed] = [B.stateName("ordered"), B.stateName("closed")];
  const outcomeShape = B.schemaName("outcome-answer");
  const escalateBound: BoundDecl = {
    max: options.defaultMaxExchanges,
    ...(Object.keys(options.projectMaxExchanges).length > 0
      ? { byField: { field: "project", values: options.projectMaxExchanges } }
      : {}),
    onLimit: lead,
  };

  return B.protocolDecl({
    states: [ordered, closed],
    start: ordered,
    final: [closed],
    data: B.schemaName("outcome-data"),
    openData: B.schemaName("outcome-open-data"),
    engineManagedFields: options.compiledFields.engineManagedFields,
    children: [B.protocolName("conversation")],
    steps: [
      B.stepDecl({
        name: B.stepName("escalate"),
        from: ordered,
        to: ordered,
        needs: [B.answerNeed([lead], outcomeShape, ["LeadEscalation"])],
        [THEN]: [
          {
            kind: "open-child",
            protocol: B.protocolName("conversation"),
            forRole: cos,
            dataMap: {
              kind: B.literalArg("subject"),
              title: B.answerArg("title"),
              doneWhen: B.answerArg("doneWhen"),
              area: B.answerArg("area"),
              escalationQuestion: B.answerArg("question"),
              notes: B.literalArg([]),
            },
          },
        ],
        bound: escalateBound,
      }),
      B.stepDecl({
        name: B.stepName("complete"),
        from: ordered,
        to: closed,
        needs: [
          B.answerNeed([lead], outcomeShape, ["OutcomeResult"]),
          B.childrenEndedNeed({ allowEmpty: true }),
        ],
        [THEN]: [
          { kind: "record-data", mode: "set", targetField: "summary", fromAnswerField: "summary" },
        ],
      }),
    ],
  });
}
