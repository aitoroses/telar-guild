import { roleName, viewPolicy } from "./builder.ts";
import type { RoleDecl, RoleName } from "./types.ts";

export const GUILD_ROLE_NAMES = [
  "user",
  "chief-of-staff",
  "lead",
  "builder",
  "verifier",
  "reviewer",
  "architect",
  "maintainer",
] as const;

export type GuildRole = (typeof GUILD_ROLE_NAMES)[number];

const GUILD_ROLE_SET: ReadonlySet<string> = new Set<string>(GUILD_ROLE_NAMES);

export function isGuildRole(value: string): value is GuildRole {
  return GUILD_ROLE_SET.has(value);
}

export function guildRoleName(role: GuildRole): RoleName {
  return roleName(role);
}

export const GUILD_ROLES: Readonly<Record<GuildRole, RoleDecl>> = Object.freeze({
  user: viewPolicy("all"),
  "chief-of-staff": viewPolicy("all"),
  lead: viewPolicy("lineage"),
  builder: viewPolicy("lineage"),
  verifier: viewPolicy("blind"),
  reviewer: viewPolicy("blind"),
  architect: viewPolicy("all"),
  maintainer: viewPolicy("all"),
});
