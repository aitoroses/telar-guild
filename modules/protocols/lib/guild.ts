import type * as Schema from "effect/Schema";
import {
  isAdmittedGuildConfig,
  resolveSettings,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import * as M from "../../messages/index.ts";
import * as B from "./builder.ts";
import { GUILD_CLASSES, guildClassName } from "./classes.ts";
import { compileSpec, type CompiledSpec } from "./compile.ts";
import { compileConversationFields, conversationProtocol } from "./conversation.ts";
import { assertMessagePayloadAudience, lowerEffectSchema } from "./lower-schema.ts";
import { installJudgments, type JudgmentProtocol } from "./judgment.ts";
import { compileOutcomeFields, outcomeProtocol } from "./outcome.ts";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import { GUILD_ROLES } from "./roles.ts";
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
];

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
  assertMessagePayloadAudience(schemas, B.schemaName("ask-brief-payload"));
  return { schemas, convFields, outcomeFields };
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
  const { schemas, convFields, outcomeFields } = compileGuildSchemas();
  const spec = installJudgments(
    {
      name: B.specName("guild"),
      governedBy: guildClassName("decide-as-user"),
      schemas,
      classes: GUILD_CLASSES,
      roles: GUILD_ROLES,
      messages: {
        [M.AskBriefMessageKind.name]: B.messageDecl({
          payload: B.schemaName("ask-brief-payload"),
          template: M.AskBriefMessageKind.template.raw,
        }),
      },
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
    options?.judgments ?? [],
  );
  return compileSpec(spec);
}
