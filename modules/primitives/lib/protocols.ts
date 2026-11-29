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
