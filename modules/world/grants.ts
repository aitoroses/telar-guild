import * as Predicate from "effect/Predicate";
import {
  type AdmissionProblem,
  type FilesGrantDecl,
  type GranteeGrantsDecl,
  type NetworkGrantDecl,
  type ProcessGrantDecl,
  type Profile,
  type RoleSeatingBase,
  type RootGrantDecl,
  type Seating,
  type TelarSpecV1,
} from "telar/spec";
import { CLAUDE_CODE_RUNNER_ID, GIT_WORKSPACE_GRANT, claudeCodeRunner } from "telar/std";
import {
  RETIRED_RUNNER_FIX,
  RETIRED_RUNNER_REASON,
  classifyRepoRemote,
  parseHttpEndpointUrl,
  retiredRunnerPaths,
  type AdmittedGuildConfig,
} from "../config/index.ts";
import { GUILD_ROLE_NAMES, type GuildRole } from "../primitives/index.ts";
import {
  investigationSeats,
  isInvestigator,
  isolationRequired,
  investigationRunner,
  investigationId,
  investigationGrants,
} from "./investigation.ts";
import { GUILD_ACP_RUNTIME_ID } from "./runtime/acp.ts";
import { SEAT_BASE_GRANT, SEAT_RETURN_GRANTS } from "./workspace/index.ts";

export type GuildRunners = readonly [typeof claudeCodeRunner, typeof investigationRunner];
export const GUILD_RUNNERS: GuildRunners = Object.freeze([
  claudeCodeRunner,
  investigationRunner,
] as const);

export type RunnerSurface = "interactive" | "headless";
export type GuildRunnerId = GuildRunners[number]["id"];

export const GUILD_RUNNER_SURFACES: Readonly<Record<GuildRunnerId, RunnerSurface>> = Object.freeze({
  [CLAUDE_CODE_RUNNER_ID]: "headless",
  [investigationId]: "headless",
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

/** A role seated on runtime profiles, which never inherits `seating.runner`. */
function roleProfiles(entry: RoleSeatingBase): readonly Profile[] | undefined {
  if (entry.profiles !== undefined) return entry.profiles;
  return entry.profile !== undefined ? [entry.profile] : undefined;
}

export function admitRunnerSurfaces(seating: GuildSeating): readonly AdmissionProblem[] {
  const problems: AdmissionProblem[] = retiredRunnerPaths(seating).map((path) => ({
    path: path.join("."),
    message: RETIRED_RUNNER_REASON,
    fix: RETIRED_RUNNER_FIX,
  }));
  if (seating.runner === investigationId)
    problems.push({
      path: "seating.runner",
      message: "Investigation runner cannot be the default",
      fix: "Assign it to retro or gardener only.",
    });
  for (const [role, entry] of Object.entries(seating.roles ?? {})) {
    if (
      role === "investigation-notifier" &&
      (entry.manual !== true || Object.keys(entry).length !== 1)
    )
      problems.push({
        path: "seating.roles." + role,
        message: "Only the installation can send an investigation notice",
        fix: "Keep the notifier manual without a runtime.",
      });
    if (entry.runner === investigationId && !isInvestigator(role))
      problems.push({
        path: "seating.roles." + role,
        message: "Expected an investigator",
        fix: "Assign it to retro or gardener only.",
      });
  }
  for (const role of Object.keys(investigationSeats)) {
    const entry = seating.roles?.[role];
    if (
      entry === undefined ||
      (entry.manual === false &&
        entry.runner === investigationId &&
        Object.keys(entry).every((key) => key === "manual" || key === "runner")) ||
      (entry.manual === true && Object.keys(entry).every((key) => key === "manual"))
    ) {
      continue;
    }
    problems.push({
      path: "seating.roles." + role,
      message: isolationRequired,
      fix: "Use a manual seat or explicitly select the investigation runner with manual: false.",
    });
  }
  for (const role of INTERACTIVE_GUILD_ROLES) {
    const entry = seating.roles?.[role];
    if (entry?.manual === true || (entry !== undefined && roleProfiles(entry) !== undefined)) {
      continue;
    }
    const runner = entry?.runner ?? seating.runner;
    if (runner === undefined || !isGuildRunnerId(runner)) continue;
    if (GUILD_RUNNER_SURFACES[runner] === "headless") {
      problems.push({
        path: entry?.runner !== undefined ? `seating.roles.${role}.runner` : "seating.runner",
        message: `HEADLESS_INTERACTIVE_ROLE: role "${role}" interacts with people and cannot use headless runner "${runner}"`,
        fix: `Seat seating.roles["${role}"] on ${GUILD_ACP_RUNTIME_ID} profiles (chief-of-staff in live mode) or set seating.roles["${role}"].manual = true.`,
      });
    }
  }
  return problems;
}

export type GuildSeating = Seating<GuildRunners>;

export const DEFAULT_GUILD_SEATING: GuildSeating = {
  onStuckRole: "chief-of-staff",
  roles: {
    user: { manual: true },
    "chief-of-staff": { wakeOnReply: true, onStuckRole: "area" },
    ...investigationSeats,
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

export const GITHUB_TOKEN_SECRET_REF = "github:token" as const;

const GITHUB_API_AUTHORITY = "api.github.com";
const GUILD_GITHUB_OBSERVER_PREFIX = "guild/observe/github-";
const GUILD_GITHUB_ACTION_PREFIX = "guild/action/github-";

const DEFAULT_GITHUB_API: NetworkGrantDecl = {
  scheme: "https",
  authority: GITHUB_API_AUTHORITY,
  methods: ["GET"],
  pathPrefixes: ["/repos/"],
};

const GUILD_GITHUB_SECRETS: readonly string[] = Object.freeze([GITHUB_TOKEN_SECRET_REF]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return Predicate.isObject(value) && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function guildGithubNetworkGrant(githubApi: NetworkGrantDecl): NetworkGrantDecl {
  const scheme = githubApi.scheme ?? "https";
  const isGithubHttps =
    scheme === "https" && githubApi.authority.toLowerCase() === GITHUB_API_AUTHORITY;
  const methods = githubApi.methods ?? (["GET"] as const);
  const mergedMethods = [...methods];
  for (const required of ["GET", "PATCH"] as const) {
    if (!mergedMethods.includes(required)) mergedMethods.push(required);
  }
  const [firstMethod, ...restMethods] = mergedMethods;
  const secrets = isGithubHttps
    ? Object.freeze([...new Set([...(githubApi.secrets ?? []), ...GUILD_GITHUB_SECRETS])])
    : githubApi.secrets;
  return Object.freeze({
    ...githubApi,
    methods: Object.freeze([firstMethod ?? ("GET" as const), ...restMethods] as const),
    ...(secrets !== undefined ? { secrets } : {}),
  });
}

type GithubMethod = "GET" | "PATCH";

interface GithubEndpointRequirement {
  readonly method: GithubMethod;
  readonly suffix: string;
}

const GITHUB_OBSERVER_ENDPOINTS: Readonly<Record<string, readonly GithubEndpointRequirement[]>> =
  Object.freeze({
    "guild/observe/github-merged/1": Object.freeze([
      { method: "GET" as const, suffix: "/commits/" },
      { method: "GET" as const, suffix: "/pulls/" },
      { method: "GET" as const, suffix: "/branches/" },
      { method: "GET" as const, suffix: "/compare/" },
    ]),
    "guild/observe/github-pr-prod-size/1": Object.freeze([
      { method: "GET" as const, suffix: "/commits/" },
      { method: "GET" as const, suffix: "/pulls/" },
      { method: "GET" as const, suffix: "/contents/" },
    ]),
    "guild/observe/github-release-contains/1": Object.freeze([
      { method: "GET" as const, suffix: "/commits/" },
      { method: "GET" as const, suffix: "/releases/latest" },
      { method: "GET" as const, suffix: "/compare/" },
    ]),
  });

const GITHUB_ACTION_ENDPOINTS: Readonly<Record<string, readonly GithubEndpointRequirement[]>> =
  Object.freeze({
    "guild/action/github-close-outcome-prs/1": Object.freeze([
      { method: "GET" as const, suffix: "/pulls" },
      { method: "GET" as const, suffix: "/pulls/" },
      { method: "PATCH" as const, suffix: "/pulls/" },
    ]),
  });

function pathPrefixCovers(grantPrefix: string, requiredPath: string): boolean {
  if (grantPrefix === "/") return requiredPath.startsWith("/");
  if (grantPrefix.endsWith("/")) return requiredPath.startsWith(grantPrefix);
  return requiredPath === grantPrefix || requiredPath.startsWith(`${grantPrefix}/`);
}

function grantCovers(
  grant: NetworkGrantDecl,
  authorityLower: string,
  method: GithubMethod,
  requiredPath: string,
): boolean {
  return (
    (grant.scheme ?? "https") === "https" &&
    grant.authority.toLowerCase() === authorityLower &&
    (grant.methods === undefined || grant.methods.includes(method)) &&
    (grant.pathPrefixes === undefined ||
      grant.pathPrefixes.some((prefix) => pathPrefixCovers(prefix, requiredPath))) &&
    (grant.secrets ?? []).includes(GITHUB_TOKEN_SECRET_REF)
  );
}

function repoBasePath(owner: string | undefined, name: string | undefined): string | undefined {
  return owner !== undefined && name !== undefined ? `/repos/${owner}/${name}` : undefined;
}

function endpointChecksFor(
  repoBase: string | undefined,
  requirements: readonly GithubEndpointRequirement[] | undefined,
  fallbackMethods: readonly GithubMethod[],
): readonly { readonly method: GithubMethod; readonly path: string }[] {
  if (repoBase === undefined) {
    return fallbackMethods.map((method) => ({ method, path: "/repos/" }));
  }
  if (requirements !== undefined) {
    return requirements.map(({ method, suffix }) => ({ method, path: `${repoBase}${suffix}` }));
  }
  return fallbackMethods.map((method) => ({ method, path: `${repoBase}/` }));
}

function literalArgString(value: unknown): string | undefined {
  return isRecord(value) ? nonEmptyString(value["$literal"]) : undefined;
}

function githubRuleRepoBases(rules: unknown): readonly string[] {
  if (!isRecord(rules) || !isRecord(rules["projects"])) return [];
  const bases: string[] = [];
  const seen = new Set<string>();
  for (const project of Object.values(rules["projects"])) {
    if (!isRecord(project) || !Array.isArray(project["repos"])) continue;
    for (const repo of project["repos"]) {
      if (!isRecord(repo)) continue;
      const remote = nonEmptyString(repo["remote"]);
      if (remote === undefined) continue;
      const classified = classifyRepoRemote(remote);
      if (classified["_tag"] !== "GitHub") continue;
      const base = `/repos/${classified.owner}/${classified.name}`;
      const key = base.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      bases.push(base);
    }
  }
  return bases;
}

/**
 * Fails guild admission when any declared `guild/observe/github-*` observer or
 * `guild/action/github-*` action targets HTTPS without a matching `roster.grants.guild.network`
 * grant carrying `github:token` whose method and `pathPrefixes` cover every declared endpoint.
 */
export function checkGithubObserverAuth(spec: TelarSpecV1): readonly string[] {
  const guildNetwork = spec.roster.grants?.["guild"]?.network ?? [];
  const violations: string[] = [];
  for (const [checkName, decl] of Object.entries(spec.checks)) {
    const observe = decl.observe;
    if (observe === undefined || !observe.observer.startsWith(GUILD_GITHUB_OBSERVER_PREFIX)) {
      continue;
    }
    const params = observe.params;
    const topScheme = nonEmptyString(params["apiScheme"]) ?? "https";
    const topAuthority = nonEmptyString(params["apiAuthority"]) ?? GITHUB_API_AUTHORITY;
    const topOwner = nonEmptyString(params["owner"]);
    const topName = nonEmptyString(params["name"]);
    const rawTargets: {
      readonly scheme: string;
      readonly authority: string;
      readonly repoBase: string | undefined;
    }[] = [];
    const byRepo = params["byRepo"];
    if (isRecord(byRepo) && Object.keys(byRepo).length > 0) {
      for (const entry of Object.values(byRepo)) {
        if (!isRecord(entry)) continue;
        rawTargets.push({
          scheme: nonEmptyString(entry["apiScheme"]) ?? topScheme,
          authority: nonEmptyString(entry["apiAuthority"]) ?? topAuthority,
          repoBase: repoBasePath(
            nonEmptyString(entry["owner"]) ?? topOwner,
            nonEmptyString(entry["name"]) ?? topName,
          ),
        });
      }
    } else {
      rawTargets.push({
        scheme: topScheme,
        authority: topAuthority,
        repoBase: repoBasePath(topOwner, topName),
      });
    }
    const requirements = GITHUB_OBSERVER_ENDPOINTS[observe.observer];
    const seen = new Set<string>();
    for (const target of rawTargets) {
      if (target.scheme !== "https") continue;
      const authorityLower = target.authority.toLowerCase();
      for (const req of endpointChecksFor(target.repoBase, requirements, ["GET"])) {
        const key = `${authorityLower}|${req.method}|${req.path}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (
          !guildNetwork.some((grant) => grantCovers(grant, authorityLower, req.method, req.path))
        ) {
          violations.push(
            `check "${checkName}" (${observe.observer}) targets ${req.method} https://${target.authority}${req.path} without a matching "${GITHUB_TOKEN_SECRET_REF}" grant in roster.grants.guild.network`,
          );
        }
      }
    }
  }

  const ruleRepoBases = githubRuleRepoBases(spec.rules);
  if (ruleRepoBases.length > 0) {
    for (const [protoName, proto] of Object.entries(spec.protocols)) {
      const effects = [
        ...(proto.withdraw?.then ?? []),
        ...proto.steps.flatMap((s) => s.then ?? []),
      ];
      const seenAction = new Set<string>();
      for (const effect of effects) {
        if (
          effect.kind !== "call-action" ||
          !effect.action.startsWith(GUILD_GITHUB_ACTION_PREFIX)
        ) {
          continue;
        }
        const scheme = literalArgString(effect.args["apiScheme"]) ?? "https";
        if (scheme !== "https") continue;
        const authority = literalArgString(effect.args["apiAuthority"]) ?? GITHUB_API_AUTHORITY;
        const authorityLower = authority.toLowerCase();
        const requirements = GITHUB_ACTION_ENDPOINTS[effect.action];
        for (const repoBase of ruleRepoBases) {
          for (const req of endpointChecksFor(repoBase, requirements, ["GET", "PATCH"])) {
            const key = `${effect.action}|${authorityLower}|${req.method}|${req.path}`;
            if (seenAction.has(key)) continue;
            seenAction.add(key);
            if (
              !guildNetwork.some((grant) =>
                grantCovers(grant, authorityLower, req.method, req.path),
              )
            ) {
              violations.push(
                `action "${effect.action}" on protocol "${protoName}" targets ${req.method} https://${authority}${req.path} without a matching "${GITHUB_TOKEN_SECRET_REF}" grant in roster.grants.guild.network`,
              );
            }
          }
        }
      }
    }
  }
  return violations;
}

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

const GUILD_RUNNER_ROOTS: readonly RootGrantDecl[] = Object.freeze([
  Object.freeze({ root: "home" }),
  Object.freeze({ root: "repos" }),
  Object.freeze({ root: "workspaces" }),
  Object.freeze({ root: "cache" }),
]);

const GUILD_RUNNER_FILES: readonly FilesGrantDecl[] = Object.freeze([
  Object.freeze({ root: "workspaces", mode: "read-write" }),
  Object.freeze({ root: "cache", mode: "read-write" }),
]);

/** Derives per-grantee runner process grants from the effective guild seating. */
export function deriveRunnerProcessGrants(
  seating: GuildSeating = DEFAULT_GUILD_SEATING,
): RunnerProcessGrantSet {
  const roles = seating.roles ?? {};
  const runners = new Set<string | undefined>();
  if (GUILD_ROLE_NAMES.some((name) => !isInvestigator(name) && roles[name] === undefined)) {
    runners.add(seating.runner);
  }
  let usesGuildRuntime = false;
  let investigates = false;
  for (const [name, role] of Object.entries(roles)) {
    if (isInvestigator(name) && role.manual === false && role.runner === investigationId)
      investigates = true;
    if (isInvestigator(name) || role.manual === true) continue;
    const profiles = roleProfiles(role);
    if (profiles === undefined) runners.add(role.runner ?? seating.runner);
    else if (profiles.some((p) => p.runtime === GUILD_ACP_RUNTIME_ID)) usesGuildRuntime = true;
  }
  const guild = Object.freeze([
    ...(usesGuildRuntime ? [...GIT_WORKSPACE_GRANT, SEAT_BASE_GRANT, ...SEAT_RETURN_GRANTS] : []),
    ...(investigates ? investigationGrants : []),
  ]);
  const std = runners.has(CLAUDE_CODE_RUNNER_ID)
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

function mergeFiles(
  existing: readonly FilesGrantDecl[] | undefined,
  required: readonly FilesGrantDecl[],
): readonly FilesGrantDecl[] {
  const byRoot = new Map<string, FilesGrantDecl>();
  for (const entry of existing ?? []) {
    byRoot.set(entry.root, entry);
  }
  for (const entry of required) {
    const prior = byRoot.get(entry.root);
    if (prior === undefined || (prior.mode === "read" && entry.mode !== "read")) {
      byRoot.set(entry.root, entry);
    }
  }
  return Object.freeze([...byRoot.values()]);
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
      ...(key === "guild" && list.includes(SEAT_BASE_GRANT)
        ? {
            roots: mergeRoots(existing?.roots, GUILD_RUNNER_ROOTS),
            files: mergeFiles(existing?.files, GUILD_RUNNER_FILES),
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
  let hasMeasureCommand = false;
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
        hasMeasureCommand = true;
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
  const guildNetwork: readonly NetworkGrantDecl[] = [guildGithubNetworkGrant(githubApi)];
  const baseGrants = Object.freeze({
    guild: Object.freeze({
      read: true,
      network: Object.freeze(guildNetwork),
    }),
    "telar.std": Object.freeze({
      process: Object.freeze(stdProcess),
      network: Object.freeze(stdNetwork),
      ...(hasMeasureCommand ? { roots: Object.freeze([Object.freeze({ root: "repos" })]) } : {}),
      ...(config.data.federation ? { instances: Object.freeze(["*"] as const) } : {}),
      clock: true,
    }),
  });
  return attachRunnerGrants(baseGrants, seating);
}
