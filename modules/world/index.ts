import type { GranteeGrantsDecl } from "telar/spec";
import type { AdmittedGuildConfig } from "../config/index.ts";
import {
  DEFAULT_GUILD_SEATING,
  GITHUB_TOKEN_SECRET_REF,
  GUILD_RUNNERS,
  GUILD_RUNNER_SURFACES,
  INTERACTIVE_GUILD_ROLES,
  TELAR_SHOW_GRANT,
  admitRunnerSurfaces,
  attachRunnerGrants,
  checkGithubObserverAuth,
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
  BB_RUNNER_ID,
  BbOptionsSchema,
  DEFAULT_FAILOVER_COOLDOWN_MS,
  HANDOFF_OUTPUT_MAX_CHARS,
  bbRunner,
  buildRotatedPrompt,
  resolveParentThread,
  rotateBbThread,
  shouldIncludeHandoffOutput,
  truncateHandoffOutput,
  type BbEffort,
  type BbOptions,
  type BbCompactionTrigger,
  type BbSpawnOverrides,
  type RotateBbThreadInput,
} from "./runners/bb.ts";

export {
  DEFAULT_GUILD_SEATING,
  GITHUB_TOKEN_SECRET_REF,
  GUILD_RUNNERS,
  GUILD_RUNNER_SURFACES,
  INTERACTIVE_GUILD_ROLES,
  TELAR_SHOW_GRANT,
  admitRunnerSurfaces,
  attachRunnerGrants,
  checkGithubObserverAuth,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  type GuildGrantOptions,
  type GuildRunnerId,
  type GuildRunners,
  type GuildSeating,
  type RunnerSurface,
};
export { TELAR_SHOW_TIMEOUT_MS, attachSeatShow, readSeatShowText } from "./runners/bb-show.ts";
export { guildObservers, type GuildObservers };
export {
  MAX_PROD_LINES,
  evaluatePrProdSize,
  isProductionPath,
  parseGitattributesGenerated,
  type PrDiffFile,
  type PrProdSizeOptions,
  type PrProdSizeResult,
} from "./prod-diff.ts";
export {
  GITHUB_PR_PROD_SIZE_OBSERVER_ID,
  decodeBase64Utf8,
  githubPrProdSizeObserver,
  type GithubPrProdSizeParams,
} from "./observers/github-pr-prod-size.ts";
export {
  GITHUB_RELEASE_CONTAINS_OBSERVER_ID,
  githubReleaseContainsObserver,
  type GithubReleaseContainsParams,
} from "./observers/github-release-contains.ts";
export {
  GITHUB_CLOSE_OUTCOME_PRS_ACTION_ID,
  OUTCOME_WITHDRAW_TARGET_KINDS,
  OutcomeWithdrawTargetRowSchema,
  githubCloseOutcomePrs,
  outcomeWithdrawTargets,
  type GithubCloseOutcomePrsInputFields,
  type OutcomeWithdrawTargetRow,
} from "./actions/github-close-outcome-prs.ts";
export {
  bbArchiveArgs,
  bbLogArgs,
  bbProjectCreateArgs,
  bbProviderListArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadOutputArgs,
  bbThreadReparentArgs,
  bbThreadTitle,
  bbThreadUpdateModelArgs,
  parseBbProjectCreate,
  parseBbProviderAvailability,
  parseBbProviderInventory,
  parseBbShow,
  parseBbShowFailure,
  parseBbSpawn,
  type BbProviderInventory,
  type BbShowFailure,
  type BbShowResult,
  type ProviderCaps,
} from "./runners/bb-cli.ts";
export {
  SEAT_THREAD_GRACE_MS,
  bbThreadListArgs,
  parseBbThreadList,
  type BbListedThread,
} from "./runners/bb-seat-threads.ts";
export {
  extractBbLogErrorText,
  hasRecordedFailedAccounts,
  isCompactionUnsupportedError,
  isProviderLevelError,
  parseFailedAccounts,
  recordFailedAccount,
  serializeFailedAccounts,
} from "./runners/bb-failover.ts";
export {
  decideRoutedFollowUp,
  matchSeatRoutingRule,
  readAdoptedRoutingRules,
  requireEligibleCandidate,
  resolveEligibleCandidates,
  resolveSeatRouteContext,
  type AdoptedAccount,
  type AdoptedRouteTarget,
  type AdoptedRoutingRule,
  type AdoptedRoutingRules,
  type CurrentSeatRoute,
  type ResolvedRouteCandidate,
  type RoutedWakeDecision,
  type RoutedWakeMigrate,
  type RoutedWakeStay,
} from "./routing/index.ts";
export { readBbSeatRoute, routedHolderFields } from "./runners/bb-wake-routed.ts";
export {
  parseBbCompletedTurns,
  type BbCompletedTurn,
  type BbCompletedTurnsResult,
  type BbNativeTurnUsage,
  type BbProviderThreadIdRank,
  type BbTrailingNativeUsage,
  type BbTrailingNativeUsd,
  type BbTranscriptHomes,
} from "./runners/bb-log.ts";
export {
  MODEL_PRICING,
  calculateUsageUsd,
  lookupModelPricing,
  normalizeModelId,
  type LongContextTier,
  type ModelPricingEntry,
  type ModelRateTier,
  type UsagePricingOptions,
  type UsageTokens,
} from "./pricing/index.ts";
export {
  TRANSCRIPT_COLLECTOR_GRANT,
  TRANSCRIPT_COLLECTOR_PY,
  classifyBbProviderFamily,
  collectSeatTranscriptUsage,
  isValidProviderThreadId,
  resolveTranscriptHome,
  type SeatTranscriptCollectInput,
  type TranscriptHomes,
  type TranscriptProviderFamily,
} from "./runners/bb-transcript-collect.ts";
export {
  attributeTranscriptUsage,
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
  type AttributedTranscriptUsage,
  type TranscriptUsageEntry,
  type TurnWindowInput,
} from "./runners/bb-transcripts.ts";
export {
  BB_RUNNER_ID,
  BbOptionsSchema,
  DEFAULT_FAILOVER_COOLDOWN_MS,
  HANDOFF_OUTPUT_MAX_CHARS,
  bbRunner,
  buildRotatedPrompt,
  resolveParentThread,
  rotateBbThread,
  shouldIncludeHandoffOutput,
  truncateHandoffOutput,
  type BbEffort,
  type BbOptions,
  type BbCompactionTrigger,
  type BbSpawnOverrides,
  type RotateBbThreadInput,
};
export {
  PENDING_FINDING_FIELDS,
  PendingFindingRowSchema,
  pendingFindings,
  pendingFindingsBlock,
  type PendingFindingRow,
} from "./findings/index.ts";
export {
  WORKTREE_PREFACE,
  existingSeatEnvironment,
  prepareSeatEnvironment,
  removeSeatEnvironment,
  projectGitRepos,
  requireRoot,
  seatProject,
  workspaceRoots,
} from "./workspace/index.ts";
export { renderRunnersReference } from "./runners-doc.ts";
export { GUILD_ACP_RUNTIME_ID, guildAcpRuntime } from "./runtime/acp.ts";
export { guildBbSurface } from "./surface/bb.ts";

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
    observers: guildObservers(config, options?.grants?.githubApi),
    grants: guildRosterGrants(config, options?.grants, options?.seating),
    runners: GUILD_RUNNERS,
  });
}
