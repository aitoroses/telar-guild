import type { GuildRole } from "../../primitives/index.ts";
import { roleName, viewPolicy } from "./builder.ts";
import type { RoleDecl, RoleName } from "./types.ts";

export const SEAT_LABEL_KEYS: {
  readonly runtime: "runtime";
  readonly model: "model";
  readonly account: "account";
} = Object.freeze({
  runtime: "runtime",
  model: "model",
  account: "account",
});
export type SeatLabelKey = (typeof SEAT_LABEL_KEYS)[keyof typeof SEAT_LABEL_KEYS];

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
