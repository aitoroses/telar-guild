import {
  type GranteeGrantsDecl,
  type NetworkGrantDecl,
  type ProcessGrantDecl,
  type Seating,
} from "telar/spec";
import { CLAUDE_CODE_RUNNER_ID, type claudeCodeRunner } from "telar/std";
import { parseHttpEndpointUrl, type AdmittedGuildConfig } from "../config/index.ts";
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
  const defaultRunner = seating.runner;
  const defaultBin = bbExecutable(seating.options);
  const bbBins = new Set<string>();
  let usesClaude = false;
  const record = (runner: string | undefined, options: unknown): void => {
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
  const derivedNetwork: NetworkGrantDecl[] = [];
  const seenNetwork = new Set<string>();
  const derivedProcess: ProcessGrantDecl[] = [];
  const seenProcess = new Set<string>();
  const ciSecrets = new Set<string>();
  const addProcessCommand = (command: readonly [string, ...string[]]): void => {
    const [executable, ...args] = command;
    const key = JSON.stringify([executable, args]);
    if (seenProcess.has(key)) return;
    seenProcess.add(key);
    derivedProcess.push(Object.freeze({ executable, args: Object.freeze(args) }));
  };
  for (const project of config.projects) {
    for (const repo of project.data.repos) {
      if (repo.ci["_tag"] === "Checks" && repo.ci.access["_tag"] === "Token") {
        ciSecrets.add(repo.ci.access.secretRef);
      }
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
  const githubSecrets = [...new Set([...(githubApi.secrets ?? []), ...[...ciSecrets].toSorted()])];
  const stdNetwork: readonly NetworkGrantDecl[] = [
    ciSecrets.size > 0
      ? Object.freeze({ ...githubApi, secrets: Object.freeze(githubSecrets) })
      : githubApi,
    ...derivedNetwork,
  ];
  const baseGrants = Object.freeze({
    "telar.std": Object.freeze({
      process: Object.freeze(stdProcess),
      network: Object.freeze(stdNetwork),
      clock: true,
    }),
  });
  return attachRunnerGrants(baseGrants, seating);
}
