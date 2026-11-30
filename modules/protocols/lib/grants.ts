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

export function repoOwnerAndName(
  remote: string,
): { readonly owner: string; readonly name: string } | undefined {
  const slug = repoSlugFromRemote(remote, "");
  const slash = slug.indexOf("/");
  if (slash <= 0 || slash === slug.length - 1) return undefined;
  const owner = slug.slice(0, slash);
  const name = slug.slice(slash + 1);
  if (owner.includes("/") || name.includes("/")) return undefined;
  return { owner, name };
}

function endpointNetworkGrant(rawUrl: string): NetworkGrantDecl | undefined {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  if (parsed.host.length === 0) return undefined;
  const scheme = parsed.protocol === "http:" ? "http" : "https";
  const prefix = parsed.pathname.length > 0 ? parsed.pathname : "/";
  return Object.freeze({
    scheme,
    authority: parsed.host,
    methods: Object.freeze(["GET"] as const),
    pathPrefixes: Object.freeze([prefix] as const),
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

export function guildRosterGrants(
  config: AdmittedGuildConfig,
  options?: GuildGrantOptions,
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
      network: Object.freeze(stdNetwork),
      clock: true,
      git: Object.freeze({
        repos: Object.freeze([...repos]),
        pushBranches: Object.freeze([]),
      }),
    }),
  });
}
