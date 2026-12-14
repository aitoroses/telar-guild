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

const CARGO_TARGET_ROLES: ReadonlySet<string> = new Set<GuildRole>([
  "builder",
  "verifier",
  "reviewer",
  "architect",
]);

/** The one Rust rule every worker guide and ACP turn carries; Cargo projects only. */
export const CARGO_TARGET_RULE =
  "When the repo builds with Cargo, keep compiler output in this seat's measured storage. Before any build, check, test, review or proof, read the effective target and build directories from the environment you started in (cargo metadata --offline --no-deps --format-version 1 reports target_directory and build_directory after CARGO_TARGET_DIR, CARGO_BUILD_BUILD_DIR, Cargo config, flags and wrappers), confirm both sit under the installation's cache, and keep them in every subprocess, temporary checkout and fixture, even after changing directory or environment; find built binaries there. Never send output to a temporary directory, scratch, or a fallback when the target is busy, and never write one seat's path into another seat's recipe. Keep every required check and flag. A proof that needs isolation or another target triple uses only a location the installation provisioned for it. When no such location exists or either directory conflicts, stop before compiling and report the command, the effective paths and what to provision by your role's usual question route. Operator setup: https://github.com/aitoroses/telar-guild/blob/main/docs/learn/configuration-and-seating.md#cargo-build-targets";

/** The Cargo target rule for a worker role's turn, or "" for any other role. */
export function cargoTargetRule(role: string): string {
  return CARGO_TARGET_ROLES.has(role) ? CARGO_TARGET_RULE : "";
}
