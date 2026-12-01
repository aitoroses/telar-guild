import type { GranteeGrantsDecl } from "telar/spec";
import { claudeCodeRunner } from "telar/std";
import type { AdmittedGuildConfig } from "../config/index.ts";
import {
  DEFAULT_GUILD_SEATING,
  GUILD_RUNNER_SURFACES,
  INTERACTIVE_GUILD_ROLES,
  admitRunnerSurfaces,
  attachRunnerGrants,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  type GuildGrantOptions,
  type GuildRunnerId,
  type GuildSeating,
  type RunnerSurface,
} from "./grants.ts";
import { guildObservers, type GuildObservers } from "./observers.ts";
import {
  BB_RUNNER_ID,
  BbOptionsSchema,
  bbRunner,
  resolveParentThread,
  type BbEffort,
  type BbOptions,
} from "./runners/bb.ts";

export {
  DEFAULT_GUILD_SEATING,
  GUILD_RUNNER_SURFACES,
  INTERACTIVE_GUILD_ROLES,
  admitRunnerSurfaces,
  attachRunnerGrants,
  deriveRunnerProcessGrants,
  guildRosterGrants,
  type GuildGrantOptions,
  type GuildRunnerId,
  type GuildSeating,
  type RunnerSurface,
};
export { guildObservers, type GuildObservers };
export {
  bbArchiveArgs,
  bbProjectCreateArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadTitle,
  parseBbProjectCreate,
  parseBbShow,
  parseBbSpawn,
} from "./runners/bb-cli.ts";
export {
  BB_RUNNER_ID,
  BbOptionsSchema,
  bbRunner,
  resolveParentThread,
  type BbEffort,
  type BbOptions,
};
export { renderRunnersReference } from "./runners-doc.ts";

export type GuildRunners = readonly [typeof bbRunner, typeof claudeCodeRunner];

export const GUILD_RUNNERS: GuildRunners = [bbRunner, claudeCodeRunner];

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
