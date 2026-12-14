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

const REPOSITORY_WORKERS: ReadonlySet<string> = new Set<GuildRole>([
  "builder",
  "verifier",
  "reviewer",
  "architect",
]);

export const REPOSITORY_RULE =
  "Read each repo's root AGENTS.md and applicable directory instructions at the revision you work on. Recheck when scope or revision changes. Without a root file, only investigate or carry out an authorized preparation change. Land it before product edits. Follow local checks within your role. Keep outputs in assigned measured storage, including in child processes and fixtures. Wait on busy resources. Record gaps and continue when verification is clear. For a missing guarantee or conflict, stop that step and report evidence through your role.";

export function repositoryRule(role: string): string {
  return REPOSITORY_WORKERS.has(role) ? REPOSITORY_RULE : "";
}
