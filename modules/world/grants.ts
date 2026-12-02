import {
  type AdmissionProblem,
  type GranteeGrantsDecl,
  type NetworkGrantDecl,
  type ProcessGrantDecl,
  type RootGrantDecl,
  type Seating,
} from "telar/spec";
import { CLAUDE_CODE_RUNNER_ID, GIT_WORKSPACE_GRANT, claudeCodeRunner } from "telar/std";
import { parseHttpEndpointUrl, type AdmittedGuildConfig } from "../config/index.ts";
import { GUILD_ROLE_NAMES, type GuildRole } from "../primitives/index.ts";
import { BB_DEFAULT_BIN, BB_RUNNER_ID } from "./runners/bb-options.ts";
import { bbRunner } from "./runners/bb.ts";

export type GuildRunners = readonly [typeof bbRunner, typeof claudeCodeRunner];
export const GUILD_RUNNERS: GuildRunners = Object.freeze([bbRunner, claudeCodeRunner] as const);

export type RunnerSurface = "interactive" | "headless";
export type GuildRunnerId = GuildRunners[number]["id"];

export const GUILD_RUNNER_SURFACES: Readonly<Record<GuildRunnerId, RunnerSurface>> = Object.freeze({
  [BB_RUNNER_ID]: "interactive",
  [CLAUDE_CODE_RUNNER_ID]: "headless",
});

export const INTERACTIVE_GUILD_ROLES: readonly GuildRole[] = Object.freeze([
  "chief-of-staff",
  "area",
  "area-architect",
  "topic",
]);

function isGuildRunnerId(runner: string): runner is GuildRunnerId {
  return Object.hasOwn(GUILD_RUNNER_SURFACES, runner);
}

export function admitRunnerSurfaces(seating: GuildSeating): readonly AdmissionProblem[] {
  const problems: AdmissionProblem[] = [];
  for (const role of INTERACTIVE_GUILD_ROLES) {
    const entry = seating.roles?.[role];
    if (entry?.manual === true) continue;
    const runner = entry?.runner ?? seating.runner;
    if (runner === undefined || !isGuildRunnerId(runner)) continue;
    if (GUILD_RUNNER_SURFACES[runner] === "headless") {
      problems.push({
        path: entry?.runner !== undefined ? `seating.roles.${role}.runner` : "seating.runner",
        message: `HEADLESS_INTERACTIVE_ROLE: role "${role}" interacts with people and cannot use headless runner "${runner}"`,
        fix: `Set seating.roles["${role}"].runner to an interactive runner (${BB_RUNNER_ID}) or set seating.roles["${role}"].manual = true.`,
      });
    }
  }
  return problems;
}

export type GuildSeating = Seating<GuildRunners>;

export const DEFAULT_GUILD_SEATING: GuildSeating = {
  runner: BB_RUNNER_ID,
  roles: {
    user: { manual: true },
  },
};

export interface GuildGrantOptions {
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
  methods: ["GET"],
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

function bbExecutable(options: unknown): string {
  if (typeof options === "object" && options !== null && !Array.isArray(options)) {
    const bin: unknown = Reflect.get(options, "bin");
    if (typeof bin === "string" && bin.trim().length > 0) return bin;
  }
  return BB_DEFAULT_BIN;
}

function bbUsageCommand(options: unknown): readonly [string, ...string[]] | undefined {
  if (typeof options !== "object" || options === null || Array.isArray(options)) return undefined;
  const raw: unknown = Reflect.get(options, "usageCommand");
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const parts: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0) return undefined;
    parts.push(item);
  }
  const [executable, ...rest] = parts;
  return executable !== undefined ? [executable, ...rest] : undefined;
}

const GUILD_RUNNER_ROOTS: readonly RootGrantDecl[] = Object.freeze([
  Object.freeze({ root: "home" }),
  Object.freeze({ root: "repos" }),
  Object.freeze({ root: "workspaces" }),
]);

/** Derives per-grantee runner process grants from the effective guild seating. */
export function deriveRunnerProcessGrants(
  seating: GuildSeating = DEFAULT_GUILD_SEATING,
): RunnerProcessGrantSet {
  const defaultRunner = seating.runner;
  const defaultBin = bbExecutable(seating.options);
  const defaultUsageCommand = bbUsageCommand(seating.options);
  const bbBins = new Set<string>();
  const usageCommands = new Map<string, readonly [string, ...string[]]>();
  let usesClaude = false;
  const recordUsage = (cmd: readonly [string, ...string[]] | undefined): void => {
    if (cmd === undefined) return;
    const key = JSON.stringify(cmd);
    if (!usageCommands.has(key)) usageCommands.set(key, cmd);
  };
  const record = (runner: string | undefined, options: unknown): void => {
    if (runner === BB_RUNNER_ID) {
      bbBins.add(options !== undefined ? bbExecutable(options) : defaultBin);
      recordUsage(bbUsageCommand(options) ?? defaultUsageCommand);
    } else if (runner === CLAUDE_CODE_RUNNER_ID) {
      usesClaude = true;
    }
  };
  const roles = seating.roles ?? {};
  if (GUILD_ROLE_NAMES.some((name) => roles[name] === undefined)) {
    record(defaultRunner, seating.options);
  }
  for (const role of Object.values(roles)) {
    if (role.manual !== true) record(role.runner ?? defaultRunner, role.options);
  }
  const bbProcess = [...bbBins]
    .toSorted()
    .flatMap((executable) => [
      Object.freeze({ executable, argsPrefix: Object.freeze(["thread"] as const) }),
      Object.freeze({ executable, argsPrefix: Object.freeze(["project", "create"] as const) }),
    ]);
  const usageProcess = [...usageCommands.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([, [executable, ...argsPrefix]]) =>
      Object.freeze({ executable, argsPrefix: Object.freeze(argsPrefix) }),
    );
  const guild =
    bbProcess.length > 0
      ? Object.freeze([...bbProcess, ...usageProcess, ...GIT_WORKSPACE_GRANT])
      : Object.freeze([]);
  const std = usesClaude
    ? [Object.freeze({ executable: "claude", argsPrefix: Object.freeze([] as const) })]
    : [];
  return Object.freeze({ guild, std: Object.freeze(std) });
}

function mergeRoots(
  existing: readonly RootGrantDecl[] | undefined,
  required: readonly RootGrantDecl[],
): readonly RootGrantDecl[] {
  const names = new Set((existing ?? []).map((entry) => entry.root));
  const out = [...(existing ?? [])];
  for (const entry of required) {
    if (!names.has(entry.root)) {
      names.add(entry.root);
      out.push(entry);
    }
  }
  return Object.freeze(out);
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
      ...(key === "guild"
        ? {
            roots: mergeRoots(existing?.roots, GUILD_RUNNER_ROOTS),
            read: true,
          }
        : {}),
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
  const stdProcess: readonly ProcessGrantDecl[] = [
    ...derivedProcess,
    ...(options?.extraProcess ?? []),
  ];
  const githubApi = options?.githubApi ?? DEFAULT_GITHUB_API;
  const stdNetwork: readonly NetworkGrantDecl[] = [githubApi, ...derivedNetwork];
  const baseGrants = Object.freeze({
    "telar.std": Object.freeze({
      process: Object.freeze(stdProcess),
      network: Object.freeze(stdNetwork),
      clock: true,
    }),
  });
  return attachRunnerGrants(baseGrants, seating);
}
