import type * as Schema from "effect/Schema";
import type { TelarSpecV1 as WireSpec } from "telar/spec";
import {
  isAdmittedGuildConfig,
  resolveSettings,
  seenPath,
  type AdmittedGuildConfig,
  type SeenPath,
} from "../../config/index.ts";
import * as M from "../../messages/index.ts";
import type { GuildProjectProtocol } from "../../primitives/index.ts";
import { positiveInt, schemaName } from "./builder.ts";
import { COMPARE_CHECKS, COMPARE_SCHEMAS } from "./compare.ts";
import { DEFAULT_JUDGMENT_LADDER, judgmentProtocol, type JudgmentProtocol } from "./judgment.ts";
import { lowerEffectSchema } from "./lower-schema.ts";
import {
  OUTCOME_WORLD_CHECKS,
  OUTCOME_WORLD_SCHEMAS,
  SEEN_QUESTION,
  compileOutcomeSchemas,
  outcomeProtocol,
  type OutcomeConfigProjection,
} from "./outcome-protocol.ts";
import type { Policy } from "./policy.ts";
import type { Question } from "./question.ts";
import { compileReadingSchemas, proofProtocol, readingProtocol } from "./reading.ts";
import { DESIGN_SIZE_QUESTION, RESULT_SIZE_QUESTION } from "./sizing.ts";
import type { PositiveInt, ProtocolDecl, SchemaName, TypeSchema } from "./types.ts";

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

const briefSchemaNames = new Set([
  "typed-ref",
  "brief-option",
  "brief-recommendation",
  "std-brief",
]);

function compileGuildSchemas(projection: OutcomeConfigProjection) {
  const refs = new Map<Schema.Top, SchemaName>(
    NAMED_MESSAGE_SCHEMAS.map(([k, s]) => [s, schemaName(k)]),
  );
  const reading = compileReadingSchemas({ refs });
  const outcome = compileOutcomeSchemas(projection, { refs });
  const schemas: Record<string, TypeSchema> = {
    ...COMPARE_SCHEMAS,
    ...OUTCOME_WORLD_SCHEMAS,
    ...reading.schemas,
    ...outcome.schemas,
  };
  for (const [k, s] of NAMED_MESSAGE_SCHEMAS) {
    if (!briefSchemaNames.has(k)) schemas[k] = lowerEffectSchema(s, { refs });
  }
  return { refs, schemas, reading, outcome };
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
    maxReopenRounds[project.data.id] = positiveInt(settings.maxReopenRounds.value);
    seenBy[project.data.id] = seenPath(project);
    areaByProject[project.data.id] = project.data.area;
    regressionClassByProject[project.data.id] = settings.allowNoRegressionOverride.value
      ? "accept-regression"
      : "decide-as-user";
  }
  return Object.freeze({
    defaultMaxReopenRounds: positiveInt(config.data.defaults.maxReopenRounds),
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

export const GUILD_JUDGMENT_SPECS: readonly (readonly [Question<string, unknown>, Policy])[] = [
  [DESIGN_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER],
  [RESULT_SIZE_QUESTION, DEFAULT_JUDGMENT_LADDER],
  [SEEN_QUESTION, DEFAULT_JUDGMENT_LADDER],
];

// Outcome, reading, proof, and their judgments stay on wire declarations until #106 and #107 land.
export function legacyProtocols(config: AdmittedGuildConfig): Pick<
  WireSpec,
  "schemas" | "checks" | "protocols"
> & {
  readonly judgments: readonly JudgmentProtocol[];
  readonly projectIds: readonly string[];
} {
  const projection = projectOutcomeConfig(config);
  const defaultMaxExchanges = positiveInt(config.data.defaults.maxExchangesPerConversation);
  const projectMaxExchanges: Record<string, PositiveInt> = Object.fromEntries(
    config.projects.map((p) => [
      p.data.id,
      positiveInt(
        resolveSettings(config, { areaId: p.data.area, projectId: p.data.id })
          .maxExchangesPerConversation.value,
      ),
    ]),
  );
  const { refs, schemas, reading, outcome } = compileGuildSchemas(projection);
  const orderProtocols: { readonly [P in GuildProjectProtocol]: ProtocolDecl } = {
    outcome: outcomeProtocol({
      defaultMaxExchanges,
      projectMaxExchanges,
      projection,
      compiledFields: outcome.outcomeFields,
    }),
  };
  return {
    projectIds: Object.keys(projection.areaByProject),
    schemas,
    checks: { ...COMPARE_CHECKS, ...OUTCOME_WORLD_CHECKS },
    protocols: {
      ...orderProtocols,
      reading: readingProtocol(reading.readingFields),
      proof: proofProtocol(reading.proofFields),
    },
    judgments: GUILD_JUDGMENT_SPECS.map(([question, policy]) =>
      judgmentProtocol(question, policy, { refs }),
    ),
  };
}
