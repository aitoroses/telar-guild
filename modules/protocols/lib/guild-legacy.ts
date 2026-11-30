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
import { positiveInt, schemaName } from "./builder.ts";
import { lowerEffectSchema } from "./lower-schema.ts";
import type { OutcomeConfigProjection } from "./outcome-contracts.ts";
import { compileReadingSchemas, proofProtocol, readingProtocol } from "./reading.ts";
import type { PositiveInt, SchemaName, TypeSchema } from "./types.ts";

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

// Reading and proof stay on wire declarations until #107 lands.
export function legacyProtocols(): Pick<WireSpec, "schemas" | "protocols"> {
  const refs = new Map<Schema.Top, SchemaName>(
    NAMED_MESSAGE_SCHEMAS.map(([k, s]) => [s, schemaName(k)]),
  );
  const reading = compileReadingSchemas({ refs });
  const schemas: Record<string, TypeSchema> = { ...reading.schemas };
  for (const [k, s] of NAMED_MESSAGE_SCHEMAS) {
    if (!briefSchemaNames.has(k)) schemas[k] = lowerEffectSchema(s, { refs });
  }
  return {
    schemas,
    protocols: {
      reading: readingProtocol(reading.readingFields),
      proof: proofProtocol(reading.proofFields),
    },
  };
}
