import type { GranteeGrantsDecl } from "telar/spec";
import type { AdmittedGuildConfig } from "../config/index.ts";
import {
  DEFAULT_GUILD_SEATING,
  GUILD_RUNNERS,
  GUILD_RUNNER_SURFACES,
  INTERACTIVE_GUILD_ROLES,
  admitRunnerSurfaces,
  attachRunnerGrants,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  type GuildGrantOptions,
  type GuildRunnerId,
  type GuildRunners,
  type GuildSeating,
  type RunnerSurface,
} from "./grants.ts";
import { guildObservers, type GuildObservers } from "./observers.ts";
import {
  BB_DEFAULT_BIN,
  BB_RUNNER_ID,
  BbEffortSchema,
  BbOptionsSchema,
  bbRunner,
  resolveParentThread,
  resolveSectionName,
  type BbEffort,
  type BbHolderOverlay,
  type BbOptions,
} from "./runners/bb.ts";

export {
  DEFAULT_GUILD_SEATING,
  GUILD_RUNNERS,
  GUILD_RUNNER_SURFACES,
  INTERACTIVE_GUILD_ROLES,
  admitRunnerSurfaces,
  attachRunnerGrants,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  type GuildGrantOptions,
  type GuildRunnerId,
  type GuildRunners,
  type GuildSeating,
  type RunnerSurface,
};
export { guildObservers, type GuildObservers };
export {
  bbArchiveArgs,
  bbLogArgs,
  bbProjectCreateArgs,
  bbSectionCreateArgs,
  bbSectionListArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadTitle,
  parseBbProjectCreate,
  parseBbSectionCreate,
  parseBbSectionList,
  parseBbShow,
  parseBbSpawn,
  type BbSection,
  type BbShowResult,
  type BbSpawnSpec,
} from "./runners/bb-cli.ts";
export {
  USAGE_READING_KEYS,
  hasCompleteNativeReadings,
  parseBbCompletedTurns,
  type BbCompletedTurn,
  type BbCompletedTurnsResult,
  type BbTrailingNativeUsd,
  type BbUsageReadings,
  type UsageReadingKey,
} from "./runners/bb-turns.ts";
export type { BbPollCursor, BbRecentTurn } from "./runners/bb-cursor.ts";
export {
  parseUsageReply,
  type UsageCommandInput,
  type UsageCommandOutput,
  type UsageCommandTurnOutput,
  type UsageTurnWindow,
} from "./runners/bb-usage.ts";
export {
  MODEL_PRICING_CATALOG,
  calculateUsageUsd,
  normalizeModelId,
  resolveModelPricing,
  roundUsd,
  type ModelPricing,
  type UsageTokenCounts,
} from "./runners/usage-pricing.ts";
export { attributeUsageEvents, type ParsedUsageEvent } from "./runners/usage-attribution.ts";
export {
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
} from "./runners/usage-parsers.ts";
export {
  collectTranscriptUsage,
  findTranscriptFile,
  isSafeProviderThreadId,
  resolveTranscriptProvider,
  resolveTranscriptRoots,
  type ResolvedTranscriptRoots,
  type TranscriptProvider,
  type TranscriptRoots,
} from "./runners/usage-transcripts.ts";
export {
  BB_DEFAULT_BIN,
  BB_RUNNER_ID,
  BbEffortSchema,
  BbOptionsSchema,
  bbRunner,
  resolveParentThread,
  resolveSectionName,
  type BbEffort,
  type BbHolderOverlay,
  type BbOptions,
};
export { renderRunnersReference } from "./runners-doc.ts";

export interface GuildWorldOptions {
  readonly grants?: GuildGrantOptions;
  readonly seating?: GuildSeating;
}

export interface GuildWorld {
  readonly observers: GuildObservers;
  readonly grants: Readonly<Record<string, GranteeGrantsDecl>>;
  readonly runners: GuildRunners;
}

/** Single entry point for everything guild contributes to the world: observers, grants, and runners. */
export function guildWorld(config: AdmittedGuildConfig, options?: GuildWorldOptions): GuildWorld {
  return Object.freeze({
    observers: guildObservers(config),
    grants: guildRosterGrants(config, options?.grants, options?.seating),
    runners: GUILD_RUNNERS,
  });
}
