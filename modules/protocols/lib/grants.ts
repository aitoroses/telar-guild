import type { GranteeGrantsDecl, NetworkGrantDecl, ProcessGrantDecl } from "telar/spec";
import type { AdmittedGuildConfig } from "../../config/index.ts";

export interface GuildGrantOptions {
  readonly builderPushBranches?: readonly string[];
  readonly githubApi?: NetworkGrantDecl;
  readonly extraProcess?: readonly ProcessGrantDecl[];
}

const DEFAULT_GITHUB_API: NetworkGrantDecl = {
  scheme: "https",
  authority: "api.github.com",
  methods: ["GET", "PUT"],
  pathPrefixes: ["/repos/"],
};

export function repoSlugFromRemote(remote: string, fallbackId: string): string {
  const trimmed = remote.trim().replace(/\.git$/, "");
  const ssh = /^[^@\s]+@[^:\s]+:([^/\s]+\/[^/\s]+)$/.exec(trimmed);
  if (ssh?.[1] !== undefined) return ssh[1];
  const url = /^https?:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)$/.exec(trimmed);
  if (url?.[1] !== undefined) return url[1];
  return fallbackId;
}

export function guildRosterGrants(
  config: AdmittedGuildConfig,
  options?: GuildGrantOptions,
): Readonly<Record<string, GranteeGrantsDecl>> {
  const repoSet = new Set<string>();
  const protectedBranches = new Set<string>(["main"]);
  for (const project of config.projects) {
    for (const repo of project.data.repos) {
      repoSet.add(repoSlugFromRemote(repo.remote, repo.id));
      protectedBranches.add(repo.defaultBranch);
    }
  }
  const repos = [...repoSet].toSorted();
  const builderPushBranches: string[] = [];
  for (const branch of options?.builderPushBranches ?? []) {
    if (protectedBranches.has(branch)) {
      throw new Error(`Push grant refused for protected default branch ${JSON.stringify(branch)}`);
    }
    if (!builderPushBranches.includes(branch)) {
      builderPushBranches.push(branch);
    }
  }
  const stdProcess: readonly ProcessGrantDecl[] = [
    { executable: "git", argsPrefix: ["-C"] },
    { executable: "gh", argsPrefix: ["api"] },
    { executable: "gh", argsPrefix: ["pr", "merge"] },
    ...(options?.extraProcess ?? []),
  ];
  return Object.freeze({
    builder: Object.freeze({
      process: Object.freeze([{ executable: "git", argsPrefix: ["-C"] }]),
      git: Object.freeze({
        repos: Object.freeze([...repos]),
        pushBranches: Object.freeze(builderPushBranches),
      }),
    }),
    "telar.std": Object.freeze({
      process: Object.freeze(stdProcess),
      network: Object.freeze([options?.githubApi ?? DEFAULT_GITHUB_API]),
      clock: true,
      git: Object.freeze({
        repos: Object.freeze([...repos]),
        pushBranches: Object.freeze([]),
      }),
    }),
  });
}
