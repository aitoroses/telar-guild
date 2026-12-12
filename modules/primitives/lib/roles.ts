import * as Schema from "effect/Schema";

export const GUILD_ROLE_NAMES = [
  "user",
  "chief-of-staff",
  "area",
  "area-architect",
  "topic",
  "lead",
  "builder",
  "verifier",
  "reviewer",
  "architect",
  "retro",
  "gardener",
] as const;

export type GuildRole = (typeof GUILD_ROLE_NAMES)[number];

export const GuildRoleSchema: Schema.Literals<typeof GUILD_ROLE_NAMES> =
  Schema.Literals(GUILD_ROLE_NAMES);

const GUILD_ROLE_SET: ReadonlySet<string> = new Set<string>(GUILD_ROLE_NAMES);

export function isGuildRole(value: string): value is GuildRole {
  return GUILD_ROLE_SET.has(value);
}
