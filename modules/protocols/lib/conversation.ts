import * as Schema from "effect/Schema";
import {
  AskBriefMessageKind,
  BriefReturnedMessageKind,
  BriefSchema,
  DecisionClassSchema,
  PendingOperationSchema,
  RecordedDecisionSchema,
  type DecisionClass,
  type OperationClassOf,
  type PendingOperation,
  type RecordedDecision,
  type StdBrief,
  type TalkingAnswer,
} from "../../messages/index.ts";
import * as B from "./builder.ts";
import { guildClassName, type GuildClass } from "./classes.ts";
import {
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import type { LowerSchemaOptions } from "./lower-schema.ts";
import { ladder, rungLabel, type Policy } from "./policy.ts";
import { defineQuestion, oneLine, questionId, questionText, type Question } from "./question.ts";
import { guildRoleName } from "./roles.ts";
import type { BoundDecl, PositiveInt, ProtocolDecl, StepDecl } from "./types.ts";

const NE = Schema.NonEmptyString;
const THEN = "then" as const;

export const CONVERSATION_PROTOCOL_NAME = "conversation";
export const BRIEF_CLEAR_STEP_NAME = "brief-clear";

export const CLARITY_QUESTION: Question<"yes" | "missing", StdBrief> = defineQuestion({
  id: questionId("clarity"),
  text: questionText("Is this Brief clear, complete, and ready for the User?"),
  input: BriefSchema,
  options: [
    { id: "yes", description: oneLine("Brief is clear and ready for the User") },
    { id: "missing", description: oneLine("Brief is missing context, options, or evidence") },
  ],
  requiresEvidence: false,
  onSettle: {
    missing: [
      {
        kind: "emit-message",
        messageKind: B.messageKindName(BriefReturnedMessageKind.name),
        toRole: guildRoleName("chief-of-staff"),
        payloadMap: { missing: B.fieldArg("lastRationale") },
      },
    ],
  },
});

export const CLARITY_POLICY: Policy = ladder(
  [{ role: "reviewer", label: rungLabel("cheap"), threshold: 0.9 }],
  { role: "architect", label: rungLabel("strong") },
);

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
  readonly pendingBrief?: StdBrief;
  readonly pendingAsk?: string;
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
  pendingBrief: {
    owner: "engine",
    schema: BriefSchema,
    optional: true,
    allowFromParentEffect: false,
  },
  pendingAsk: {
    owner: "engine",
    schema: NE,
    optional: true,
    allowFromParentEffect: false,
  },
  previousCase: { owner: "caller", schema: NE, optional: true },
});

export function compileConversationFields(options?: LowerSchemaOptions): CompiledProtocolFields {
  return compileProtocolFieldTable(CONVERSATION_FIELD_TABLE, options);
}

export type DecideAnswerTag = Extract<TalkingAnswer, { readonly _tag: `Decide${string}` }>["_tag"];
export type AskAnswerTag = Extract<TalkingAnswer, { readonly _tag: `Ask${string}` }>["_tag"];

type AnswerStepSpecMap<A extends { readonly _tag: string; readonly operation: PendingOperation }> =
  {
    readonly [Tag in A["_tag"]]: {
      readonly step: string;
      readonly class: OperationClassOf<Extract<A, { readonly _tag: Tag }>["operation"]> &
        GuildClass;
    };
  };

export type DecideSpecMap = AnswerStepSpecMap<
  Extract<TalkingAnswer, { readonly _tag: DecideAnswerTag }>
>;
export type AskSpecMap = AnswerStepSpecMap<Extract<TalkingAnswer, { readonly _tag: AskAnswerTag }>>;

const DECIDE_SPECS: DecideSpecMap = {
  DecideNonReserved: { step: "decide-non-reserved", class: "decide-as-user" },
  DecideSpend: { step: "decide-money", class: "money" },
  DecideCredential: { step: "decide-credentials", class: "credentials" },
  DecideExternalMessage: { step: "decide-people", class: "people" },
  DecideIrreversible: { step: "decide-irreversible", class: "irreversible" },
};

const ASK_SPECS: AskSpecMap = {
  AskNonReserved: { step: "ask-non-reserved", class: "decide-as-user" },
  AskSpend: { step: "ask-money", class: "money" },
  AskCredential: { step: "ask-credentials", class: "credentials" },
  AskExternalMessage: { step: "ask-people", class: "people" },
  AskIrreversible: { step: "ask-irreversible", class: "irreversible" },
};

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
  const [user, cos, lead, reviewer] = [
    guildRoleName("user"),
    guildRoleName("chief-of-staff"),
    guildRoleName("lead"),
    guildRoleName("reviewer"),
  ];
  const [open, talking, checkingBrief, waiting, closing, closed] = [
    B.stateName("open"),
    B.stateName("talking"),
    B.stateName("checking-brief"),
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
  const clarityProto = B.protocolName(CLARITY_QUESTION.id);
  const clarityWhere = { childField: "subject", parentField: "pendingAsk" } as const;

  const decideSteps: StepDecl[] = Object.entries(DECIDE_SPECS).map(([variant, spec]) =>
    B.stepDecl({
      name: B.stepName(spec.step),
      from: talking,
      to: talking,
      needs: [
        B.answerNeed([user, cos], talkingShape, [variant]),
        B.authNeed(guildClassName(spec.class)),
      ],
      [THEN]: [
        {
          kind: "record-data",
          mode: "append",
          targetField: "decisions",
          valueMap: {
            operation: B.answerArg("operation"),
            outcome: B.answerArg("outcome"),
            rationale: B.answerArg("rationale"),
            class: B.literalArg(spec.class),
          },
        },
      ],
      bound: exRef,
    }),
  );

  const askSteps: StepDecl[] = Object.entries(ASK_SPECS).map(([variant, spec]) =>
    B.stepDecl({
      name: B.stepName(spec.step),
      from: talking,
      to: checkingBrief,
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
          value: B.literalArg(spec.class),
        },
        {
          kind: "record-data",
          mode: "set",
          targetField: "pendingBrief",
          value: B.answerArg("brief"),
        },
        {
          kind: "record-data",
          mode: "set",
          targetField: "pendingAsk",
          value: B.causeArg("fact"),
        },
        {
          kind: "open-child",
          protocol: clarityProto,
          forRole: reviewer,
          dataMap: {
            question: B.literalArg(CLARITY_QUESTION.id),
            questionVersion: B.literalArg(CLARITY_QUESTION.version),
            outcomes: B.literalArg(CLARITY_QUESTION.options.map((o) => o.id)),
            input: B.answerArg("brief"),
            subject: B.causeArg("fact"),
          },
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
    states: [open, talking, checkingBrief, waiting, closing, closed],
    start: open,
    final: [closed],
    data: B.schemaName("conversation-data"),
    openData: B.schemaName("conversation-open-data"),
    engineManagedFields: options.compiledFields.engineManagedFields,
    predecessorField: "previousCase",
    roleViews: { "chief-of-staff": B.viewPolicy("lineage", { includePredecessor: true }) },
    children: [B.protocolName("outcome"), clarityProto],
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
              subtraction: B.answerArg("subtraction"),
              governingDecisions: B.fieldArg("decisions"),
            },
          },
        ],
        bound: exRef,
      }),
      ...askSteps,
      B.stepDecl({
        name: B.stepName(BRIEF_CLEAR_STEP_NAME),
        from: checkingBrief,
        to: waiting,
        needs: [
          B.childrenEndedInNeed({
            protocol: clarityProto,
            state: B.stateName("settled-yes"),
            where: clarityWhere,
            allowEmpty: false,
          }),
        ],
        [THEN]: [
          {
            kind: "emit-message",
            messageKind: askBrief,
            toRole: user,
            payloadMap: { brief: B.fieldArg("pendingBrief") },
          },
        ],
      }),
      B.stepDecl({
        name: B.stepName("brief-unclear"),
        from: checkingBrief,
        to: talking,
        needs: [
          B.childrenEndedInNeed({
            protocol: clarityProto,
            state: B.stateName("settled-missing"),
            where: clarityWhere,
            allowEmpty: false,
          }),
        ],
      }),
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
