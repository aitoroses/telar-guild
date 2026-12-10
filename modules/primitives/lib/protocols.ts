import * as Schema from "effect/Schema";

export const GUILD_PROJECT_PROTOCOL_NAMES = ["outcome"] as const;

export type GuildProjectProtocol = (typeof GUILD_PROJECT_PROTOCOL_NAMES)[number];

export const GuildProjectProtocolSchema: Schema.Literals<typeof GUILD_PROJECT_PROTOCOL_NAMES> =
  Schema.Literals(GUILD_PROJECT_PROTOCOL_NAMES);

const GUILD_PROJECT_PROTOCOL_SET: ReadonlySet<string> = new Set<string>(
  GUILD_PROJECT_PROTOCOL_NAMES,
);

export function isGuildProjectProtocol(value: string): value is GuildProjectProtocol {
  return GUILD_PROJECT_PROTOCOL_SET.has(value);
}

/**
 * Typed sentinel written by `guild/upcaster/outcome/1` when a pre-upgrade open outcome holds a
 * non-id `repo` value that matches no configured repository remote. Rejected on new `Built` and
 * `AlreadyMet` answers; admitted on outcome data and repo check inputs so adoption never pins and
 * GitHub observers surface a `MISSING_REPO_ID` observer-error for lead recovery.
 */
export const UNMAPPED_LEGACY_REPO = "unmapped:legacy-repo" as const;
