import type * as Schema from "effect/Schema";
import {
  isAdmittedGuildConfig,
  resolveSettings,
  seenPath,
  type AdmittedGuildConfig,
  type SeenPath,
} from "../../config/index.ts";
import * as M from "../../messages/index.ts";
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
import { assertMessagePayloadAudience, lowerEffectSchema } from "./lower-schema.ts";
import {
  DEFAULT_JUDGMENT_LADDER,
  installJudgments,
  judgmentProtocol,
  type JudgmentProtocol,
} from "./judgment.ts";
import {
  OUTCOME_WORLD_CHECKS,
  OUTCOME_WORLD_SCHEMAS,
  SEEN_QUESTION,
  compileFullOutcomeSchemas,
  fullOutcomeProtocol,
} from "./outcome-next.ts";
import { compileOutcomeFields, outcomeProtocol } from "./outcome.ts";
import { compileReadingSchemas, proofProtocol, readingProtocol } from "./reading.ts";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import { GUILD_ROLES } from "./roles.ts";
import { DESIGN_SIZE_QUESTION, RESULT_SIZE_QUESTION } from "./sizing.ts";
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
  ["talking-answer", M.TalkingAnswerSchema],
  ["waiting-on-you-answer", M.WaitingOnYouAnswerSchema],
  ["reopen-request", M.ReopenRequestSchema],
  ["outcome-answer", M.OutcomeAnswerSchema],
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

function compileGuildSchemas() {
  const refs = new Map<Schema.Top, SchemaName>(
    NAMED_MESSAGE_SCHEMAS.map(([k, s]) => [s, B.schemaName(k)]),
  );
  const convFields = compileConversationFields({ refs });
  const outcomeFields = compileOutcomeFields({ refs });
  const schemas: Record<string, TypeSchema> = {
    "conversation-open-data": convFields.openData,
    "conversation-data": convFields.data,
    "outcome-open-data": outcomeFields.openData,
    "outcome-data": outcomeFields.data,
  };
  for (const [k, s] of [...NAMED_MESSAGE_SCHEMAS, ...EXTRA_SCHEMAS]) {
    schemas[k] = lowerEffectSchema(s, { refs });
  }
  for (const msg of Object.values(GUILD_MESSAGES)) {
    assertMessagePayloadAudience(schemas, msg.payload);
  }
  return { refs, schemas, convFields, outcomeFields };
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
  const { refs, schemas, convFields, outcomeFields } = compileGuildSchemas();
  const clarityJudgment = judgmentProtocol(CLARITY_QUESTION, CLARITY_POLICY, { refs });
  const spec = installJudgments(
    {
      name: B.specName("guild"),
      governedBy: guildClassName("decide-as-user"),
      schemas,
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
        outcome: outcomeProtocol({
          defaultMaxExchanges,
          projectMaxExchanges,
          compiledFields: outcomeFields,
        }),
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
    [clarityJudgment, ...(options?.judgments ?? [])],
  );
  return compileSpec(spec);
}

export function nextInstallation(
  config: AdmittedGuildConfig,
  options?: GuildInstallationOptions,
): CompiledSpec {
  const base = guildInstallation(config, options).spec;
  const projection = projectOutcomeConfig(config);
  const refs = new Map<Schema.Top, SchemaName>(
    NAMED_MESSAGE_SCHEMAS.map(([k, s]) => [s, B.schemaName(k)]),
  );
  const reading = compileReadingSchemas({ refs });
  const outcomeNext = compileFullOutcomeSchemas("outcome-next", projection, { refs });
  const defaultMaxExchanges = B.positiveInt(config.data.defaults.maxExchangesPerConversation);
  const projectMaxExchanges: Record<string, PositiveInt> = Object.fromEntries(
    config.projects.map((p) => [
      p.data.id,
      B.positiveInt(
        resolveSettings(config, { areaId: p.data.area, projectId: p.data.id })
          .maxExchangesPerConversation.value,
      ),
    ]),
  );
  const spec = installJudgments(
    {
      ...base,
      schemas: {
        ...base.schemas,
        ...COMPARE_SCHEMAS,
        ...OUTCOME_WORLD_SCHEMAS,
        ...reading.schemas,
        ...outcomeNext.schemas,
      },
      checks: { ...base.checks, ...COMPARE_CHECKS, ...OUTCOME_WORLD_CHECKS },
      protocols: {
        ...base.protocols,
        "outcome-next": fullOutcomeProtocol({
          name: "outcome-next",
          design: true,
          defaultMaxExchanges,
          projectMaxExchanges,
          projection,
          compiledFields: outcomeNext.fields,
        }),
        reading: readingProtocol(reading.readingFields),
        proof: proofProtocol(reading.proofFields),
      },
    },
    [
      judgmentProtocol(DESIGN_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      judgmentProtocol(RESULT_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
      judgmentProtocol(SEEN_QUESTION, DEFAULT_JUDGMENT_LADDER, { refs }),
    ],
  );
  return compileSpec(spec);
}
