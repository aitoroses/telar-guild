import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  isAdmittedGuildConfig,
  resolveSettings,
  seenPath,
  type AdmittedGuildConfig,
  type SeenPath,
} from "../../config/index.ts";
import * as M from "../../messages/index.ts";
import {
  GUILD_ROLE_NAMES,
  type GuildProjectProtocol,
  type GuildRole,
} from "../../primitives/index.ts";
import * as B from "./builder.ts";
import { GUILD_CLASSES, guildClassName } from "./classes.ts";
import { compileSpec, type CompiledSpec } from "./compile.ts";
import { COMPARE_CHECKS, COMPARE_SCHEMAS } from "./compare.ts";
import {
  CLARITY_POLICY,
  CLARITY_QUESTION,
  CONVERSATION_PROTOCOL_NAME,
  compileConversationFields,
  conversationProtocol,
} from "./conversation.ts";
import type { CaseHeadField } from "./field-table.ts";
import {
  DEFAULT_JUDGMENT_LADDER,
  JUDGMENT_INPUT_FIELD,
  installJudgments,
  judgmentProtocol,
  type JudgmentProtocol,
} from "./judgment.ts";
import { assertMessagePayloadAudience, lowerEffectSchema } from "./lower-schema.ts";
import { compileMissedAckFields, missedAckProtocol } from "./missed-ack.ts";
import {
  OUTCOME_HEAD_FIELD,
  OUTCOME_WORLD_CHECKS,
  OUTCOME_WORLD_SCHEMAS,
  SEEN_QUESTION,
  compileOutcomeSchemas,
  outcomeProtocol,
  type OutcomeConfigProjection,
} from "./outcome-protocol.ts";
import type { Question } from "./question.ts";
import {
  READING_HEAD_FIELD,
  compileReadingSchemas,
  proofProtocol,
  readingProtocol,
} from "./reading.ts";
import { GUILD_ROLES } from "./roles.ts";
import { DESIGN_SIZE_QUESTION, RESULT_SIZE_QUESTION } from "./sizing.ts";
import type {
  MessageDecl,
  PositiveInt,
  ProtocolDecl,
  RoleDecl,
  RosterCap,
  SchemaName,
  SeatBindingDecl,
  SeatLabelsDecl,
  TypeSchema,
} from "./types.ts";

const NAMED_MESSAGE_SCHEMAS: readonly (readonly [string, Schema.Top])[] = [
  ["typed-ref", M.StdTypedRefSchema],
  ["brief-option", M.StdBriefOptionSchema],
  ["brief-recommendation", M.StdBriefRecommendationSchema],
  ["std-brief", M.StdBriefSchema],
  ["decision-class", M.DecisionClassSchema],
  ["non-reserved-op", M.NonReservedOperationSchema],
  ["approve-spend-op", M.ApproveSpendOpSchema],
  ["grant-credential-op", M.GrantCredentialOpSchema],
  ["send-external-message-op", M.SendExternalMessageOpSchema],
  ["remove-contract-op", M.RemoveContractOpSchema],
  ["pending-op", M.PendingOperationSchema],
  ["recorded-decision", M.RecordedDecisionSchema],
];

const EXTRA_SCHEMAS: readonly (readonly [string, Schema.Top])[] = [
  ["waiting-on-you-answer", M.WaitingOnYouAnswerSchema],
  ["reopen-request", M.ReopenRequestSchema],
  ["ask-brief-payload", M.AskBriefPayloadSchema],
  ["brief-returned-payload", M.BriefReturnedPayloadSchema],
  ["missed-ack-answer", M.MissedAckAnswerSchema],
];

const GUILD_MESSAGES = {
  [M.AskBriefMessageKind.name]: B.messageDecl({
    payload: B.schemaName("ask-brief-payload"),
    template: M.AskBriefMessageKind.template.raw,
    ack: B.lowerAckDecl(M.AskBriefMessageKind.ack),
  }),
  [M.BriefReturnedMessageKind.name]: B.messageDecl({
    payload: B.schemaName("brief-returned-payload"),
    template: M.BriefReturnedMessageKind.template.raw,
    ack: B.lowerAckDecl(M.BriefReturnedMessageKind.ack),
  }),
};

function compileGuildSchemas(
  projection: OutcomeConfigProjection,
  messages: Readonly<Record<string, MessageDecl>>,
) {
  const refs = new Map<Schema.Top, SchemaName>(
    NAMED_MESSAGE_SCHEMAS.map(([k, s]) => [s, B.schemaName(k)]),
  );
  const convFields = compileConversationFields({ refs });
  const missedAckFields = compileMissedAckFields({ refs });
  const reading = compileReadingSchemas({ refs });
  const outcome = compileOutcomeSchemas(projection, { refs });
  const [first, ...rest] = Object.keys(projection.areaByProject);
  const talking = M.talkingAnswerSchema(
    first === undefined ? undefined : M.orderProjectSchema([first, ...rest]),
  );
  const schemas: Record<string, TypeSchema> = {
    "talking-answer": lowerEffectSchema(talking, { refs }),
    "conversation-open-data": convFields.openData,
    "conversation-data": convFields.data,
    "missed-ack-open-data": missedAckFields.openData,
    "missed-ack-data": missedAckFields.data,
    ...COMPARE_SCHEMAS,
    ...OUTCOME_WORLD_SCHEMAS,
    ...reading.schemas,
    ...outcome.schemas,
  };
  for (const [k, s] of [...NAMED_MESSAGE_SCHEMAS, ...EXTRA_SCHEMAS]) {
    schemas[k] = lowerEffectSchema(s, { refs });
  }
  for (const msg of Object.values(messages)) {
    assertMessagePayloadAudience(schemas, msg.payload);
  }
  return { refs, schemas, convFields, missedAckFields, reading, outcome };
}

export function projectOutcomeConfig(config: AdmittedGuildConfig): OutcomeConfigProjection {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError(
      "projectOutcomeConfig requires an AdmittedGuildConfig from admitGuildConfig",
    );
  }
  const maxReopenRounds: Record<string, PositiveInt> = {};
  const seenBy: Record<string, SeenPath> = {};
  const areaByProject: Record<string, string> = {};
  const regressionClassByProject: Record<string, "accept-regression" | "decide-as-user"> = {};
  for (const project of config.projects) {
    const settings = resolveSettings(config, {
      areaId: project.data.area,
      projectId: project.data.id,
    });
    maxReopenRounds[project.data.id] = B.positiveInt(settings.maxReopenRounds.value);
    seenBy[project.data.id] = seenPath(project);
    areaByProject[project.data.id] = project.data.area;
    regressionClassByProject[project.data.id] = settings.allowNoRegressionOverride.value
      ? "accept-regression"
      : "decide-as-user";
  }
  return Object.freeze({
    defaultMaxReopenRounds: B.positiveInt(config.data.defaults.maxReopenRounds),
    maxReopenRounds: Object.freeze(maxReopenRounds),
    seenBy: Object.freeze(seenBy),
    defaultArea: config.data.areas[0]?.id ?? "default",
    areaByProject: Object.freeze(areaByProject),
    defaultRegressionClass: config.data.defaults.allowNoRegressionOverride
      ? "accept-regression"
      : "decide-as-user",
    regressionClassByProject: Object.freeze(regressionClassByProject),
  });
}

export interface GuildInstallationOptions {
  readonly judgments?: readonly JudgmentProtocol[];
  readonly messages?: Readonly<Record<string, MessageDecl>>;
  readonly seatLabels?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
}

function mergeRoleSeatLabels(
  extra?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>,
): Readonly<Record<string, RoleDecl>> {
  if (extra === undefined) return GUILD_ROLES;
  const roles: Record<string, RoleDecl> = { ...GUILD_ROLES };
  for (const [role, labels] of Object.entries(extra)) {
    const base = roles[role];
    if (base === undefined || labels === undefined) continue;
    roles[role] = { ...base, seatLabels: { ...base.seatLabels, ...labels } };
  }
  return roles;
}

export function guildInstallation(
  config: AdmittedGuildConfig,
  options?: GuildInstallationOptions,
): CompiledSpec {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("guildInstallation requires an AdmittedGuildConfig from admitGuildConfig");
  }
  const projection = projectOutcomeConfig(config);
  const defaultMaxExchanges = B.positiveInt(config.data.defaults.maxExchangesPerConversation);
  const areaMaxExchanges: Record<string, PositiveInt> = Object.fromEntries(
    config.data.areas.map((a) => [
      a.id,
      B.positiveInt(resolveSettings(config, { areaId: a.id }).maxExchangesPerConversation.value),
    ]),
  );
  const projectMaxExchanges: Record<string, PositiveInt> = Object.fromEntries(
    config.projects.map((p) => [
      p.data.id,
      B.positiveInt(
        resolveSettings(config, { areaId: p.data.area, projectId: p.data.id })
          .maxExchangesPerConversation.value,
      ),
    ]),
  );
  const seating: Record<string, SeatBindingDecl> = {};
  for (const role of GUILD_ROLE_NAMES) {
    const b = config.data.seating[role];
    if (b === undefined) continue;
    seating[role] = {
      provider: b.provider,
      model: b.model,
      effort: b.effort,
      ...(b.fallback !== undefined
        ? {
            fallback: {
              provider: b.fallback.provider,
              model: b.fallback.model,
              effort: b.fallback.effort,
            },
          }
        : {}),
    };
  }
  const caps: Record<string, RosterCap> = Object.fromEntries(
    config.data.accounts.map((a) => [a.id, B.rosterCap(a.cap)]),
  );
  const messages = options?.messages ? { ...GUILD_MESSAGES, ...options.messages } : GUILD_MESSAGES;
  const { refs, schemas, convFields, missedAckFields, reading, outcome } = compileGuildSchemas(
    projection,
    messages,
  );
  const orderProtocols: { readonly [P in GuildProjectProtocol]: ProtocolDecl } = {
    outcome: outcomeProtocol({
      defaultMaxExchanges,
      projectMaxExchanges,
      projection,
      compiledFields: outcome.outcomeFields,
    }),
  };
  const baseProtocols = {
    [CONVERSATION_PROTOCOL_NAME]: conversationProtocol({
      defaultMaxExchanges,
      areaMaxExchanges,
      compiledFields: convFields,
    }),
    ...orderProtocols,
    reading: readingProtocol(reading.readingFields),
    proof: proofProtocol(reading.proofFields),
  };
  const allAcks = [
    ...Object.values(messages).map((m) => m.ack),
    ...Object.values(baseProtocols).flatMap((p) => Object.values(p.acks ?? {})),
  ];
  const spec = installJudgments(
    {
      name: B.specName("guild"),
      governedBy: guildClassName("decide-as-user"),
      schemas,
      checks: { ...COMPARE_CHECKS, ...OUTCOME_WORLD_CHECKS },
      classes: GUILD_CLASSES,
      roles: mergeRoleSeatLabels(options?.seatLabels),
      messages,
      root: B.protocolName(CONVERSATION_PROTOCOL_NAME),
      protocols: {
        ...baseProtocols,
        "missed-ack": missedAckProtocol(missedAckFields, allAcks),
      },
      roster: B.rosterDecl({
        seating,
        caps,
        spendCapUsd: B.positiveNumber(config.data.defaults.spendCapUsd),
        grants: {},
      }),
      hooks: { send: B.namespacedId("guild.send") },
    },
    [
      judgmentProtocol(CLARITY_QUESTION, CLARITY_POLICY, { refs }),
      judgmentProtocol(DESIGN_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      judgmentProtocol(RESULT_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      judgmentProtocol(SEEN_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      ...(options?.judgments ?? []),
    ],
  );
  return compileSpec(spec);
}

const GUILD_QUESTIONS: readonly Question<string, unknown>[] = [
  CLARITY_QUESTION,
  DESIGN_SIZE_QUESTION,
  RESULT_SIZE_QUESTION,
  SEEN_QUESTION,
];

export const GUILD_PROTOCOL_HEAD_FIELDS: Readonly<Record<string, CaseHeadField>> = Object.freeze({
  ...(OUTCOME_HEAD_FIELD !== undefined ? { outcome: OUTCOME_HEAD_FIELD } : {}),
  ...(READING_HEAD_FIELD !== undefined ? { reading: READING_HEAD_FIELD } : {}),
  ...Object.fromEntries(
    GUILD_QUESTIONS.filter((q) => q.input === M.Head).map((q) => [
      q.id,
      { field: JUDGMENT_INPUT_FIELD, required: true },
    ]),
  ),
});

export class MissingCaseHeadError extends Error {
  override readonly name: string = "MissingCaseHeadError";
  readonly code = "MISSING_CASE_HEAD" as const;
  readonly caseId: string;
  readonly protocol: string;
  readonly field: string;
  constructor(caseId: string, protocol: string, field: string) {
    super(`case ${caseId} (${protocol}) is missing head field "${field}"`);
    this.caseId = caseId;
    this.protocol = protocol;
    this.field = field;
  }
}

const decodeHead = Schema.decodeUnknownResult(M.Head);

export function caseHead(c: {
  readonly id: string;
  readonly protocol: string;
  readonly data: Readonly<Record<string, unknown>>;
}): M.Head | undefined {
  const decl = GUILD_PROTOCOL_HEAD_FIELDS[c.protocol];
  if (decl === undefined) return undefined;
  const raw = c.data[decl.field];
  if (raw === undefined) {
    if (decl.required) throw new MissingCaseHeadError(c.id, c.protocol, decl.field);
    return undefined;
  }
  const parsed = decodeHead(raw);
  if (Result.isFailure(parsed)) throw new MissingCaseHeadError(c.id, c.protocol, decl.field);
  return parsed.success;
}
