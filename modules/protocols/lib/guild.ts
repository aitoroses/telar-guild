import type * as Schema from "effect/Schema";
import {
  isAdmittedGuildConfig,
  resolveSettings,
  seenPath,
  type AdmittedGuildConfig,
  type SeenPath,
} from "../../config/index.ts";
import * as M from "../../messages/index.ts";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import * as B from "./builder.ts";
import { GUILD_CLASSES, guildClassName } from "./classes.ts";
import { compileSpec, type CompiledSpec } from "./compile.ts";
import { COMPARE_CHECKS, COMPARE_SCHEMAS } from "./compare.ts";
import {
  CLARITY_POLICY,
  CLARITY_QUESTION,
  compileConversationFields,
  conversationProtocol,
} from "./conversation.ts";
import {
  DEFAULT_JUDGMENT_LADDER,
  installJudgments,
  judgmentProtocol,
  type JudgmentProtocol,
} from "./judgment.ts";
import { assertMessagePayloadAudience, lowerEffectSchema } from "./lower-schema.ts";
import {
  OUTCOME_WORLD_CHECKS,
  OUTCOME_WORLD_SCHEMAS,
  SEEN_QUESTION,
  compileFullOutcomeSchemas,
  fullOutcomeProtocol,
} from "./outcome-protocol.ts";
import { compileReadingSchemas, proofProtocol, readingProtocol } from "./reading.ts";
import { GUILD_ROLES } from "./roles.ts";
import { DESIGN_SIZE_QUESTION, RESULT_SIZE_QUESTION } from "./sizing.ts";
import { TRIAGE_QUESTION, compileTriageFields, triageProtocol } from "./triage.ts";
import type { PositiveInt, RosterCap, SchemaName, SeatBindingDecl, TypeSchema } from "./types.ts";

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
];

const GUILD_MESSAGES = {
  [M.AskBriefMessageKind.name]: B.messageDecl({
    payload: B.schemaName("ask-brief-payload"),
    template: M.AskBriefMessageKind.template.raw,
  }),
  [M.BriefReturnedMessageKind.name]: B.messageDecl({
    payload: B.schemaName("brief-returned-payload"),
    template: M.BriefReturnedMessageKind.template.raw,
  }),
};

function compileGuildSchemas(projection: OutcomeConfigProjection) {
  const refs = new Map<Schema.Top, SchemaName>(
    NAMED_MESSAGE_SCHEMAS.map(([k, s]) => [s, B.schemaName(k)]),
  );
  const convFields = compileConversationFields({ refs });
  const triageFields = compileTriageFields(projection, { refs });
  const reading = compileReadingSchemas({ refs });
  const outcome = compileFullOutcomeSchemas("outcome", projection, { refs });
  const outcomeLight = compileFullOutcomeSchemas("outcome-light", projection, { refs });
  const [first, ...rest] = Object.keys(projection.allowsFull);
  const talking = M.talkingAnswerSchema(
    first === undefined ? undefined : M.orderProjectSchema([first, ...rest]),
  );
  const schemas: Record<string, TypeSchema> = {
    "talking-answer": lowerEffectSchema(talking, { refs }),
    "conversation-open-data": convFields.openData,
    "conversation-data": convFields.data,
    "triage-open-data": triageFields.openData,
    "triage-data": triageFields.data,
    ...COMPARE_SCHEMAS,
    ...OUTCOME_WORLD_SCHEMAS,
    ...reading.schemas,
    ...outcome.schemas,
    "outcome-light-open-data": outcomeLight.fields.openData,
    "outcome-light-data": outcomeLight.fields.data,
  };
  for (const [k, s] of [...NAMED_MESSAGE_SCHEMAS, ...EXTRA_SCHEMAS]) {
    schemas[k] = lowerEffectSchema(s, { refs });
  }
  for (const msg of Object.values(GUILD_MESSAGES)) {
    assertMessagePayloadAudience(schemas, msg.payload);
  }
  return { refs, schemas, convFields, triageFields, reading, outcome, outcomeLight };
}

export interface OutcomeConfigProjection {
  readonly defaultMaxReopenRounds: PositiveInt;
  readonly maxReopenRounds: Readonly<Record<string, PositiveInt>>;
  readonly defaultRequireDesignReview: boolean;
  readonly requireDesignReview: Readonly<Record<string, boolean>>;
  readonly seenBy: Readonly<Record<string, SeenPath>>;
  readonly defaultArea: string;
  readonly areaByProject: Readonly<Record<string, string>>;
  readonly defaultRegressionClass: "accept-regression" | "decide-as-user";
  readonly regressionClassByProject: Readonly<
    Record<string, "accept-regression" | "decide-as-user">
  >;
  readonly allowsLight: Readonly<Record<string, boolean>>;
  readonly allowsFull: Readonly<Record<string, boolean>>;
}

export function projectOutcomeConfig(config: AdmittedGuildConfig): OutcomeConfigProjection {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError(
      "projectOutcomeConfig requires an AdmittedGuildConfig from admitGuildConfig",
    );
  }
  const maxReopenRounds: Record<string, PositiveInt> = {};
  const requireDesignReview: Record<string, boolean> = {};
  const seenBy: Record<string, SeenPath> = {};
  const areaByProject: Record<string, string> = {};
  const regressionClassByProject: Record<string, "accept-regression" | "decide-as-user"> = {};
  const allowsLight: Record<string, boolean> = {};
  const allowsFull: Record<string, boolean> = {};
  for (const project of config.projects) {
    const settings = resolveSettings(config, {
      areaId: project.data.area,
      projectId: project.data.id,
    });
    maxReopenRounds[project.data.id] = B.positiveInt(settings.maxReopenRounds.value);
    requireDesignReview[project.data.id] = settings.requireDesignReview.value;
    seenBy[project.data.id] = seenPath(project);
    areaByProject[project.data.id] = project.data.area;
    regressionClassByProject[project.data.id] = settings.allowNoRegressionOverride.value
      ? "accept-regression"
      : "decide-as-user";
    allowsLight[project.data.id] = project.data.protocols.includes("outcome-light");
    allowsFull[project.data.id] = project.data.protocols.includes("outcome");
  }
  return Object.freeze({
    defaultMaxReopenRounds: B.positiveInt(config.data.defaults.maxReopenRounds),
    maxReopenRounds: Object.freeze(maxReopenRounds),
    defaultRequireDesignReview: config.data.defaults.requireDesignReview,
    requireDesignReview: Object.freeze(requireDesignReview),
    seenBy: Object.freeze(seenBy),
    defaultArea: config.data.areas[0]?.id ?? "default",
    areaByProject: Object.freeze(areaByProject),
    defaultRegressionClass: config.data.defaults.allowNoRegressionOverride
      ? "accept-regression"
      : "decide-as-user",
    regressionClassByProject: Object.freeze(regressionClassByProject),
    allowsLight: Object.freeze(allowsLight),
    allowsFull: Object.freeze(allowsFull),
  });
}

export interface GuildInstallationOptions {
  readonly judgments?: readonly JudgmentProtocol[];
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
  const { refs, schemas, convFields, triageFields, reading, outcome, outcomeLight } =
    compileGuildSchemas(projection);
  const spec = installJudgments(
    {
      name: B.specName("guild"),
      governedBy: guildClassName("decide-as-user"),
      schemas,
      checks: { ...COMPARE_CHECKS, ...OUTCOME_WORLD_CHECKS },
      classes: GUILD_CLASSES,
      roles: GUILD_ROLES,
      messages: GUILD_MESSAGES,
      root: B.protocolName("conversation"),
      protocols: {
        conversation: conversationProtocol({
          defaultMaxExchanges,
          areaMaxExchanges,
          compiledFields: convFields,
        }),
        triage: triageProtocol(triageFields),
        outcome: fullOutcomeProtocol({
          name: "outcome",
          design: true,
          defaultMaxExchanges,
          projectMaxExchanges,
          projection,
          compiledFields: outcome.fields,
        }),
        "outcome-light": fullOutcomeProtocol({
          name: "outcome-light",
          design: false,
          defaultMaxExchanges,
          projectMaxExchanges,
          projection,
          compiledFields: outcomeLight.fields,
        }),
        reading: readingProtocol(reading.readingFields),
        proof: proofProtocol(reading.proofFields),
      },
      roster: B.rosterDecl({
        seating,
        caps,
        spendCapUsd: B.positiveNumber(config.data.defaults.spendCapUsd),
        grants: {},
      }),
      ...(config.data.sendHook !== undefined
        ? { hooks: { send: B.namespacedId("guild.send") } }
        : {}),
    },
    [
      judgmentProtocol(CLARITY_QUESTION, CLARITY_POLICY, { refs }),
      judgmentProtocol(DESIGN_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      judgmentProtocol(RESULT_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      judgmentProtocol(SEEN_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      judgmentProtocol(TRIAGE_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      ...(options?.judgments ?? []),
    ],
  );
  return compileSpec(spec);
}
