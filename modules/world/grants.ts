import {
  type AdmissionProblem,
  type GranteeGrantsDecl,
  type NetworkGrantDecl,
  type ProcessGrantDecl,
  type Seating,
} from "telar/spec";
import { CLAUDE_CODE_RUNNER_ID, type claudeCodeRunner } from "telar/std";
import {
  parseHttpEndpointUrl,
  repoSlugFromRemote,
  type AdmittedGuildConfig,
} from "../config/index.ts";
import { BB_DEFAULT_BIN } from "./runners/bb-cli.ts";
import { BB_RUNNER_ID, type bbRunner } from "./runners/bb.ts";

export type GuildSeating = Seating<readonly [typeof bbRunner, typeof claudeCodeRunner]>;

export const DEFAULT_GUILD_SEATING: GuildSeating = {
  runner: BB_RUNNER_ID,
  roles: {
    user: { manual: true },
    "chief-of-staff": { binding: "all" },
    lead: { binding: "scope" },
    builder: { binding: "scope" },
    architect: { binding: "case" },
    verifier: { binding: "case" },
    reviewer: { binding: "case" },
    maintainer: { binding: "all" },
  },
};

export interface GuildGrantOptions {
  readonly builderPushBranches?: readonly string[];
  readonly githubApi?: NetworkGrantDecl;
  readonly extraProcess?: readonly ProcessGrantDecl[];
}

export interface RunnerProcessGrantSet {
  readonly guild: readonly ProcessGrantDecl[];
  readonly std: readonly ProcessGrantDecl[];
}

const DEFAULT_GITHUB_API: NetworkGrantDecl = {
  scheme: "https",
  authority: "api.github.com",
  methods: ["GET", "PUT"],
  pathPrefixes: ["/repos/"],
};

function endpointNetworkGrant(rawUrl: string): NetworkGrantDecl | undefined {
  const parsed = parseHttpEndpointUrl(rawUrl);
  if (parsed === undefined) return undefined;
  return Object.freeze({
    scheme: parsed.scheme,
    authority: parsed.authority,
    methods: Object.freeze(["GET"] as const),
    pathPrefixes: Object.freeze([parsed.pathPrefix] as const),
  });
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

function bbExecutable(options: unknown): string {
  if (typeof options === "object" && options !== null && !Array.isArray(options)) {
    const bin: unknown = Reflect.get(options, "bin");
    if (typeof bin === "string" && bin.trim().length > 0) return bin;
  }
  return BB_DEFAULT_BIN;
}

/** Derives per-grantee runner process grants from the effective guild seating. */
export function deriveRunnerProcessGrants(
  seating: GuildSeating = DEFAULT_GUILD_SEATING,
): RunnerProcessGrantSet {
  const defaultRunner = seating.runner ?? CLAUDE_CODE_RUNNER_ID;
  const defaultBin = bbExecutable(seating.options);
  const bbBins = new Set<string>();
  let usesClaude = false;
  const record = (runner: string, options: unknown): void => {
    if (runner === BB_RUNNER_ID) {
      bbBins.add(options !== undefined ? bbExecutable(options) : defaultBin);
    } else if (runner === CLAUDE_CODE_RUNNER_ID) {
      usesClaude = true;
    }
  };
  const roleEntries = Object.values(seating.roles ?? {});
  if (roleEntries.length === 0) {
    record(defaultRunner, seating.options);
  } else {
    for (const role of roleEntries) {
      if (role.manual !== true) record(role.runner ?? defaultRunner, role.options);
    }
  }
  const guild = [...bbBins]
    .toSorted()
    .map((executable) =>
      Object.freeze({ executable, argsPrefix: Object.freeze(["thread"] as const) }),
    );
  const std = usesClaude
    ? [Object.freeze({ executable: "claude", argsPrefix: Object.freeze([] as const) })]
    : [];
  return Object.freeze({ guild: Object.freeze(guild), std: Object.freeze(std) });
}

export function attachRunnerGrants(
  base: Readonly<Record<string, GranteeGrantsDecl>>,
  seating?: GuildSeating,
): Readonly<Record<string, GranteeGrantsDecl>> {
  const derived = deriveRunnerProcessGrants(seating);
  const out: Record<string, GranteeGrantsDecl> = { ...base };
  for (const [key, list] of [
    ["guild", derived.guild],
    ["telar.std", derived.std],
  ] as const) {
    if (list.length === 0) continue;
    const existing = out[key];
    out[key] = Object.freeze({
      ...existing,
      process: Object.freeze([...(existing?.process ?? []), ...list]),
    });
  }
  return Object.freeze(out);
}

/** Derives all roster grants (git, network, observer commands, and runner executables) from team config and seating. */
export function guildRosterGrants(
  config: AdmittedGuildConfig,
  options?: GuildGrantOptions,
  seating?: GuildSeating,
): Readonly<Record<string, GranteeGrantsDecl>> {
  const repoSet = new Set<string>();
  const protectedBranches = protectedBranchesFor(config);
  const derivedNetwork: NetworkGrantDecl[] = [];
  const seenNetwork = new Set<string>();
  const derivedProcess: ProcessGrantDecl[] = [];
  const seenProcess = new Set<string>();
  const addProcessCommand = (command: readonly [string, ...string[]]): void => {
    const [executable, ...args] = command;
    const key = JSON.stringify([executable, args]);
    if (seenProcess.has(key)) return;
    seenProcess.add(key);
    derivedProcess.push(Object.freeze({ executable, args: Object.freeze(args) }));
  };
  for (const project of config.projects) {
    for (const repo of project.data.repos) {
      repoSet.add(repoSlugFromRemote(repo.remote, repo.id));
      if (project.data.productionReady) {
        if (repo.productionCheck["_tag"] === "Endpoint") {
          const grant = endpointNetworkGrant(repo.productionCheck.url);
          if (grant !== undefined) {
            const key = `${grant.scheme ?? "https"}|${grant.authority}|${(grant.pathPrefixes ?? []).join(",")}`;
            if (!seenNetwork.has(key)) {
              seenNetwork.add(key);
              derivedNetwork.push(grant);
            }
          }
        } else if (repo.productionCheck["_tag"] === "LogQuery") {
          addProcessCommand(repo.productionCheck.command);
        }
      }
      if (repo.measureCommand !== undefined) {
        addProcessCommand(repo.measureCommand);
      }
    }
  }
  derivedNetwork.sort((a, b) =>
    `${a.authority}|${a.scheme ?? "https"}|${(a.pathPrefixes ?? []).join(",")}`.localeCompare(
      `${b.authority}|${b.scheme ?? "https"}|${(b.pathPrefixes ?? []).join(",")}`,
    ),
  );
  derivedProcess.sort((a, b) =>
    JSON.stringify([a.executable, a.args ?? []]).localeCompare(
      JSON.stringify([b.executable, b.args ?? []]),
    ),
  );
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
    ...derivedProcess,
    ...(options?.extraProcess ?? []),
  ];
  const stdNetwork: readonly NetworkGrantDecl[] = [
    options?.githubApi ?? DEFAULT_GITHUB_API,
    ...derivedNetwork,
  ];
  const baseGrants = Object.freeze({
    builder: Object.freeze({
      process: Object.freeze([{ executable: "git", argsPrefix: ["-C"] }]),
      git: Object.freeze({
        repos: Object.freeze([...repos]),
        pushBranches: Object.freeze(builderPushBranches),
      }),
    }),
    "telar.std": Object.freeze({
      process: Object.freeze(stdProcess),
      network: Object.freeze(stdNetwork),
      clock: true,
      git: Object.freeze({
        repos: Object.freeze([...repos]),
        pushBranches: Object.freeze([]),
      }),
    }),
  });
  return attachRunnerGrants(baseGrants, seating);
}
