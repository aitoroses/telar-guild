import {
  GUILD_ROLE_NAMES,
  GuildRoleSchema,
  isGuildRole,
  type GuildRole,
} from "../../primitives/index.ts";
import { roleName, viewPolicy } from "./builder.ts";
import type { RoleDecl, RoleName } from "./types.ts";

export { GUILD_ROLE_NAMES, GuildRoleSchema, isGuildRole, type GuildRole };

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
