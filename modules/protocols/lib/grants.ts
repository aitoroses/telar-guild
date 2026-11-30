import type {
  AdmissionProblem,
  GranteeGrantsDecl,
  NetworkGrantDecl,
  ProcessGrantDecl,
} from "telar/spec";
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

function protectedBranchesFor(config?: AdmittedGuildConfig): ReadonlySet<string> {
  const protectedBranches = new Set<string>(["main"]);
  if (config !== undefined) {
    for (const project of config.projects) {
      for (const repo of project.data.repos) {
        protectedBranches.add(repo.defaultBranch);
      }
    }
  }
  return protectedBranches;
}

export function admitGuildGrants(
  options: GuildGrantOptions | undefined,
  config?: AdmittedGuildConfig,
): readonly AdmissionProblem[] {
  if (options === undefined) return [];
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    return [
      {
        path: "grants",
        message: "grants must be an object",
        fix: "Set grants to an object with optional builderPushBranches, githubApi, and extraProcess fields, or omit it.",
      },
    ];
  }
  const problems: AdmissionProblem[] = [];
  const protectedBranches = protectedBranchesFor(config);
  const branches: unknown = options.builderPushBranches;
  if (branches !== undefined) {
    if (!Array.isArray(branches)) {
      problems.push({
        path: "grants.builderPushBranches",
        message: "grants.builderPushBranches must be an array of branch names",
        fix: 'Set grants.builderPushBranches to an array of non-protected feature branch names, e.g. ["feat/slice"].',
      });
    } else {
      for (let i = 0; i < branches.length; i += 1) {
        const branch: unknown = branches[i];
        if (typeof branch !== "string" || branch.trim().length === 0) {
          problems.push({
            path: `grants.builderPushBranches[${String(i)}]`,
            message: "push branch must be a non-empty string",
            fix: "Replace with a non-empty feature branch name.",
          });
        } else if (protectedBranches.has(branch)) {
          problems.push({
            path: `grants.builderPushBranches[${String(i)}]`,
            message: `push grant refused for protected default branch ${JSON.stringify(branch)}`,
            fix: `Remove ${JSON.stringify(branch)} from grants.builderPushBranches; builders push to feature branches and merges land via telar.github-merge.`,
          });
        }
      }
    }
  }
  return problems;
}

export function guildRosterGrants(
  config: AdmittedGuildConfig,
  options?: GuildGrantOptions,
): Readonly<Record<string, GranteeGrantsDecl>> {
  const repoSet = new Set<string>();
  const protectedBranches = protectedBranchesFor(config);
  for (const project of config.projects) {
    for (const repo of project.data.repos) {
      repoSet.add(repoSlugFromRemote(repo.remote, repo.id));
    }
  }
  const repos = [...repoSet].toSorted();
  const builderPushBranches: string[] = [];
  for (const branch of options?.builderPushBranches ?? []) {
    if (typeof branch !== "string" || branch.trim().length === 0 || protectedBranches.has(branch)) {
      continue;
    }
    if (!builderPushBranches.includes(branch)) {
      builderPushBranches.push(branch);
    }
  }
  const stdProcess: readonly ProcessGrantDecl[] = [
    { executable: "git", argsPrefix: ["-C"] },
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
