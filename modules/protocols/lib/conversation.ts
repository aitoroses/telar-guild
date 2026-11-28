import * as Schema from "effect/Schema";
import {
  AskBriefMessageKind,
  DecisionClassSchema,
  PendingOperationSchema,
  RecordedDecisionSchema,
  type DecisionClass,
  type PendingOperation,
  type RecordedDecision,
} from "../../messages/index.ts";
import * as B from "./builder.ts";
import { guildClassName, type GuildClass } from "./classes.ts";
import {
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import type { LowerSchemaOptions } from "./lower-schema.ts";
import { guildRoleName } from "./roles.ts";
import type { BoundDecl, PositiveInt, ProtocolDecl, StepDecl } from "./types.ts";

const NE = Schema.NonEmptyString;
const opt = Schema.optionalKey;
const THEN = "then" as const;

export type ConversationKind = "subject" | "person" | "ritual";
export const ConversationKindSchema: Schema.Codec<ConversationKind> = Schema.Literals([
  "subject",
  "person",
  "ritual",
]);

export interface ConversationOpenData {
  readonly kind: ConversationKind;
  readonly title: string;
  readonly doneWhen: string;
  readonly area: string;
  readonly notes: readonly string[];
  readonly previousCase?: string;
}

export interface ConversationData extends ConversationOpenData {
  readonly escalationQuestion?: string;
  readonly decisions: readonly RecordedDecision[];
  readonly pendingOperation?: PendingOperation;
  readonly pendingDecisionClass?: DecisionClass;
}

export const CONVERSATION_FIELD_TABLE: ProtocolFieldTable = Object.freeze({
  kind: { owner: "caller", schema: ConversationKindSchema },
  title: { owner: "caller", schema: NE },
  doneWhen: { owner: "caller", schema: NE },
  area: { owner: "caller", schema: NE },
  escalationQuestion: { owner: "engine", schema: NE, optional: true, allowFromParentEffect: true },
  notes: { owner: "caller", schema: Schema.Array(NE) },
  decisions: {
    owner: "engine",
    schema: Schema.Array(RecordedDecisionSchema),
    default: [],
    allowFromParentEffect: false,
  },
  pendingOperation: {
    owner: "engine",
    schema: PendingOperationSchema,
    optional: true,
    allowFromParentEffect: false,
  },
  pendingDecisionClass: {
    owner: "engine",
    schema: DecisionClassSchema,
    optional: true,
    allowFromParentEffect: false,
  },
  previousCase: { owner: "caller", schema: NE, optional: true },
});

const OPEN_FIELDS = {
  kind: ConversationKindSchema,
  title: NE,
  doneWhen: NE,
  area: NE,
  notes: Schema.Array(NE),
  previousCase: opt(NE),
} as const;

export const ConversationOpenDataSchema: Schema.Codec<ConversationOpenData> =
  Schema.Struct(OPEN_FIELDS);
export const ConversationDataSchema: Schema.Codec<ConversationData> = Schema.Struct({
  ...OPEN_FIELDS,
  escalationQuestion: opt(NE),
  decisions: Schema.Array(RecordedDecisionSchema),
  pendingOperation: opt(PendingOperationSchema),
  pendingDecisionClass: opt(DecisionClassSchema),
});

export function compileConversationFields(options?: LowerSchemaOptions): CompiledProtocolFields {
  return compileProtocolFieldTable(CONVERSATION_FIELD_TABLE, options);
}

const DECIDE_SPECS: readonly (readonly [string, string, GuildClass])[] = [
  ["decide-non-reserved", "DecideNonReserved", "decide-as-user"],
  ["decide-money", "DecideSpend", "money"],
  ["decide-credentials", "DecideCredential", "credentials"],
  ["decide-people", "DecideExternalMessage", "people"],
  ["decide-irreversible", "DecideIrreversible", "irreversible"],
];

const ASK_SPECS: readonly (readonly [string, string, GuildClass])[] = [
  ["ask-non-reserved", "AskNonReserved", "decide-as-user"],
  ["ask-money", "AskSpend", "money"],
  ["ask-credentials", "AskCredential", "credentials"],
  ["ask-people", "AskExternalMessage", "people"],
  ["ask-irreversible", "AskIrreversible", "irreversible"],
];

const ALLOWED_DECISION_CLASSES: readonly [
  ReturnType<typeof guildClassName>,
  ...ReturnType<typeof guildClassName>[],
] = [
  guildClassName("decide-as-user"),
  guildClassName("money"),
  guildClassName("credentials"),
  guildClassName("people"),
  guildClassName("irreversible"),
];

export function conversationProtocol(options: {
  readonly defaultMaxExchanges: PositiveInt;
  readonly areaMaxExchanges: Readonly<Record<string, PositiveInt>>;
  readonly compiledFields: CompiledProtocolFields;
}): ProtocolDecl {
  const [user, cos, lead] = [
    guildRoleName("user"),
    guildRoleName("chief-of-staff"),
    guildRoleName("lead"),
  ];
  const [open, talking, waiting, closing, closed] = [
    B.stateName("open"),
    B.stateName("talking"),
    B.stateName("waiting-on-you"),
    B.stateName("closing"),
    B.stateName("closed"),
  ];
  const [talkingShape, waitingShape, reopenShape] = [
    B.schemaName("talking-answer"),
    B.schemaName("waiting-on-you-answer"),
    B.schemaName("reopen-request"),
  ];
  const exchanges = B.boundName("exchanges");
  const exRef = B.boundRef(exchanges);
  const askBrief = B.messageKindName(AskBriefMessageKind.name);

  const decideSteps: StepDecl[] = DECIDE_SPECS.map(([name, variant, cls]) =>
    B.stepDecl({
      name: B.stepName(name),
      from: talking,
      to: talking,
      needs: [B.answerNeed([user, cos], talkingShape, [variant]), B.authNeed(guildClassName(cls))],
      [THEN]: [
        {
          kind: "record-data",
          mode: "append",
          targetField: "decisions",
          valueMap: {
            operation: B.answerArg("operation"),
            outcome: B.answerArg("outcome"),
            rationale: B.answerArg("rationale"),
            class: B.literalArg(cls),
          },
        },
      ],
      bound: exRef,
    }),
  );

  const askSteps: StepDecl[] = ASK_SPECS.map(([name, variant, cls]) =>
    B.stepDecl({
      name: B.stepName(name),
      from: talking,
      to: waiting,
      needs: [B.answerNeed([cos], talkingShape, [variant])],
      [THEN]: [
        {
          kind: "record-data",
          mode: "set",
          targetField: "pendingOperation",
          value: B.answerArg("operation"),
        },
        {
          kind: "record-data",
          mode: "set",
          targetField: "pendingDecisionClass",
          value: B.literalArg(cls),
        },
        {
          kind: "emit-message",
          messageKind: askBrief,
          toRole: user,
          payloadMap: { brief: B.answerArg("brief") },
        },
      ],
      bound: exRef,
    }),
  );

  const exchangesBound: BoundDecl = {
    max: options.defaultMaxExchanges,
    ...(Object.keys(options.areaMaxExchanges).length > 0
      ? { byField: { field: "area", values: options.areaMaxExchanges } }
      : {}),
    onLimit: cos,
  };

  return B.protocolDecl({
    states: [open, talking, waiting, closing, closed],
    start: open,
    final: [closed],
    data: B.schemaName("conversation-data"),
    openData: B.schemaName("conversation-open-data"),
    engineManagedFields: options.compiledFields.engineManagedFields,
    predecessorField: "previousCase",
    roleViews: { "chief-of-staff": B.viewPolicy("lineage", { includePredecessor: true }) },
    children: [B.protocolName("outcome")],
    bounds: { [exchanges]: exchangesBound },
    steps: [
      B.stepDecl({ name: B.stepName("start"), from: open, to: talking }),
      B.stepDecl({
        name: B.stepName("exchange"),
        from: talking,
        to: talking,
        needs: [B.answerNeed([cos], talkingShape, ["Note", "Reply"])],
        [THEN]: [
          {
            kind: "record-data",
            mode: "append",
            targetField: "notes",
            fromAnswerField: "understood",
          },
        ],
        bound: exRef,
      }),
      ...decideSteps,
      B.stepDecl({
        name: B.stepName("order-outcome"),
        from: talking,
        to: talking,
        needs: [B.answerNeed([cos], talkingShape, ["Order"])],
        [THEN]: [
          {
            kind: "open-child",
            protocol: B.protocolName("outcome"),
            forRole: lead,
            seatScopeFromField: "project",
            dataMap: {
              project: B.answerArg("project"),
              title: B.answerArg("title"),
              doneWhen: B.answerArg("doneWhen"),
              governingDecisions: B.fieldArg("decisions"),
            },
          },
        ],
        bound: exRef,
      }),
      ...askSteps,
      B.stepDecl({
        name: B.stepName("user-answers"),
        from: waiting,
        to: talking,
        needs: [B.answerNeed([user], waitingShape, ["UserReply"])],
        [THEN]: [
          { kind: "record-data", mode: "append", targetField: "notes", fromAnswerField: "reply" },
        ],
      }),
      B.stepDecl({
        name: B.stepName("resolve-pending-decision"),
        from: waiting,
        to: talking,
        needs: [
          B.answerNeed([user, cos], waitingShape, ["ResolveDecision"]),
          B.authFromFieldNeed("pendingDecisionClass", ALLOWED_DECISION_CLASSES),
        ],
        [THEN]: [
          {
            kind: "record-data",
            mode: "append",
            targetField: "decisions",
            valueMap: {
              operation: B.fieldArg("pendingOperation"),
              outcome: B.answerArg("outcome"),
              rationale: B.answerArg("rationale"),
              class: B.fieldArg("pendingDecisionClass"),
            },
          },
        ],
      }),
      B.stepDecl({
        name: B.stepName("begin-close"),
        from: talking,
        to: closing,
        needs: [B.answerNeed([user, cos], talkingShape, ["CloseRequest"])],
      }),
      B.stepDecl({
        name: B.stepName("reopen-close"),
        from: closing,
        to: talking,
        needs: [B.answerNeed([user, cos], reopenShape)],
        bound: exRef,
      }),
      B.stepDecl({
        name: B.stepName("finish"),
        from: closing,
        to: closed,
        needs: [B.childrenEndedNeed({ allowEmpty: true })],
      }),
    ],
  });
}
