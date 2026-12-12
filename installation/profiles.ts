import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { PluginCallError, type AdmissionProblem, type Profile } from "telar/spec";
import {
  IdentifierString,
  PositiveInt,
  RouteScopeSchema,
  STRICT_DECODE,
  resolveRoutingRule,
  type RoutingRule,
  type RouteContext,
} from "../modules/config/index.ts";
import { isGuildRole } from "../modules/primitives/index.ts";
import {
  GUILD_ACP_RUNTIME_ID,
  guildAcpRuntime,
  type GuildSeating,
} from "../modules/world/index.ts";

interface NamedProfile extends Profile {
  readonly runtime: typeof GUILD_ACP_RUNTIME_ID;
  readonly group?: string;
}
interface Machine {
  readonly stall?: { readonly warnAfterMs: number; readonly reviewAfterMs: number };
  readonly name: string;
  readonly profiles: Readonly<Record<string, NamedProfile>>;
  readonly roles: Readonly<Record<string, readonly [string, ...string[]]>>;
}
const ProfileSchema: Schema.Decoder<NamedProfile> = Schema.Struct({
  runtime: Schema.Literal(GUILD_ACP_RUNTIME_ID),
  account: IdentifierString,
  cfg: Schema.Record(Schema.String, Schema.Unknown),
  group: Schema.optionalKey(IdentifierString),
});
export const MachineSchema: Schema.Decoder<Machine> = Schema.Struct({
  name: IdentifierString,
  stall: Schema.optionalKey(
    Schema.Struct({ warnAfterMs: PositiveInt, reviewAfterMs: PositiveInt }),
  ),
  profiles: Schema.Record(Schema.String, ProfileSchema),
  roles: Schema.Record(Schema.String, Schema.NonEmptyArray(IdentifierString)),
});
const decodeMachine = Schema.decodeUnknownResult(MachineSchema);

interface ProfileSeat {
  readonly machine: string;
  readonly profileHook: "guild.profiles";
  readonly profiles: readonly [Profile, ...Profile[]];
}
export function expandMachine(
  raw: unknown,
  seating: GuildSeating | undefined,
  canonical: (value: unknown) => string,
): { seating: GuildSeating | undefined; problems: AdmissionProblem[] } {
  const problems: AdmissionProblem[] = [];
  for (const [role, entry] of Object.entries(seating?.roles ?? {})) {
    if (entry && (Object.hasOwn(entry, "machine") || Object.hasOwn(entry, "profileHook"))) {
      problems.push({
        path: "seating.roles." + role,
        message: "Shared routing is configured by Guild",
        fix: "Declare the role in machine.roles and remove its inline seating.",
      });
    }
  }
  if (raw === undefined) return { seating, problems };
  const decoded = decodeMachine(raw, STRICT_DECODE);
  if (Result.isFailure(decoded)) return { seating, problems };
  const machine = decoded.success;
  const roles: Record<string, ProfileSeat> = {};
  const reject = (path: string, message: string, fix: string) =>
    problems.push({ path: "machine." + path, message, fix });
  if (machine.stall) {
    const { warnAfterMs, reviewAfterMs } = machine.stall;
    if (!Object.hasOwn(machine.roles, "builder"))
      reject(
        "stall",
        "Build review requires shared builder turns",
        "Set machine.roles.builder or remove machine.stall.",
      );
    if (reviewAfterMs <= warnAfterMs)
      reject(
        "stall.reviewAfterMs",
        "Invalid review interval",
        "Choose an integer greater than warnAfterMs.",
      );
  }
  for (const [name, profile] of Object.entries(machine.profiles)) {
    if (!/^[a-z][a-z0-9-]*$/.test(name))
      reject("profiles." + name, "Invalid profile name", "Use a lowercase identifier.");
    const admitted = guildAcpRuntime.admitCfg(profile.cfg);
    if (!admitted.ok)
      reject(
        "profiles." + name + ".cfg",
        "Invalid runtime settings",
        admitted.issues[0]?.message ?? "Provide valid runtime settings.",
      );
  }
  for (const [role, names] of Object.entries(machine.roles)) {
    const path = "roles." + role;
    if (!isGuildRole(role) || role === "user" || role === "retro" || role === "gardener") {
      reject(path, "Unknown or manual role", "Select an automated Guild role.");
      continue;
    }
    if (Object.hasOwn(seating?.roles ?? {}, role)) {
      reject(path, "Role already seated", "Remove this role from seating.roles or machine.roles.");
      continue;
    }
    const seen = new Set<string>();
    const groups = new Map<string, string>();
    const profiles: Machine["profiles"][string][] = [];
    for (const [index, name] of names.entries()) {
      const item = path + "[" + index + "]";
      const p = Object.hasOwn(machine.profiles, name) ? machine.profiles[name] : undefined;
      if (!p) {
        reject(item, "Unknown profile", "Reference a name declared in machine.profiles.");
        continue;
      }
      if (seen.has(p.account))
        reject(item, "Repeated account", "Choose distinct accounts for each role.");
      if (p.group !== undefined) {
        const signature = canonical([p.runtime, p.cfg]);
        const previous = groups.get(p.group);
        if (
          previous !== undefined &&
          (previous !== signature || profiles.at(-1)?.group !== p.group)
        )
          reject(
            item,
            "Incompatible group",
            "Keep profiles with identical runtime settings adjacent in their group.",
          );
        groups.set(p.group, signature);
      }
      seen.add(p.account);
      profiles.push(p);
    }
    const [first, ...rest] = profiles;
    if (first !== undefined)
      roles[role] = {
        machine: machine.name,
        profileHook: "guild.profiles",
        profiles: [first, ...rest],
      };
  }
  if (problems.length > 0) return { seating, problems };
  return { seating: { ...seating, roles: { ...seating?.roles, ...roles } }, problems };
}

function accepts(
  profile: NamedProfile,
  target: { readonly model?: string; readonly effort?: string },
): boolean {
  return (
    target.effort === undefined &&
    (target.model === undefined || target.model === profile.cfg["model"])
  );
}

export function admitProfileRoutes(
  machine: Machine | undefined,
  routing: readonly RoutingRule[] | undefined,
): AdmissionProblem[] {
  const problems: AdmissionProblem[] = [];
  if (!machine) return problems;
  for (const [index, route] of (routing ?? []).entries()) {
    const targets = [route.prefer, ...(route.fallback ?? [])];
    for (const [role, names] of Object.entries(machine.roles)) {
      const explicit = route.match.role !== undefined;
      if (explicit && route.match.role !== role) continue;
      const context = { ...route.match, role, estimatedLines: route.match.maxEstimatedLines };
      if (!explicit && resolveRoutingRule(routing, context) !== route) continue;
      const matches = (target: RoutingRule["prefer"]) =>
        names.some((name) => {
          const profile = machine.profiles[name];
          return profile?.account === target.account && accepts(profile, target);
        });
      if (!explicit && targets.some(matches)) continue;
      for (const [i, target] of targets.entries()) {
        if (matches(target)) continue;
        problems.push({
          path: "routing[" + index + "]." + (i === 0 ? "prefer" : "fallback[" + (i - 1) + "]"),
          message: "Route does not match a profile for " + role,
          fix: "Use an account and model from machine.roles." + role + " and omit effort for ACP.",
        });
        if (!explicit) break;
      }
    }
  }
  return problems;
}

const optional = Schema.optionalKey;
const target = Schema.Struct({
  account: Schema.String,
  model: optional(Schema.String),
  effort: optional(Schema.String),
});
const decodeRequest = Schema.decodeUnknownResult(
  Schema.Struct({
    config: Schema.Struct({
      name: Schema.String,
      machine: MachineSchema,
      accounts: optional(
        Schema.Array(
          Schema.Struct({
            id: Schema.String,
            enabled: optional(Schema.Boolean),
            allowedAreas: optional(Schema.Array(Schema.String)),
          }),
        ),
      ),
      routing: optional(
        Schema.Array(
          Schema.Struct({
            match: RouteScopeSchema,
            prefer: target,
            fallback: optional(Schema.Array(target)),
          }),
        ),
      ),
      projects: optional(
        Schema.Array(Schema.Struct({ id: Schema.String, area: optional(Schema.String) })),
      ),
      areas: optional(Schema.Array(Schema.Struct({ id: Schema.String }))),
    }),
    role: Schema.String,
    binding: Schema.Struct({
      kind: Schema.String,
      field: optional(Schema.String),
      value: optional(Schema.String),
    }),
    cases: Schema.Array(
      Schema.Struct({
        protocol: Schema.String,
        data: Schema.Record(Schema.String, Schema.Unknown),
      }),
    ),
    accounts: Schema.Array(Schema.String),
  }),
);

export function routeProfiles(raw: unknown): readonly string[] {
  const decoded = decodeRequest(raw);
  if (Result.isFailure(decoded))
    throw new PluginCallError("INVALID_INPUT", "Expected a machine profile request");
  const { role, binding, config, cases, accounts } = decoded.success;
  const { machine } = config;
  if (!Object.hasOwn(machine.roles, role)) return [];
  const candidates = new Map(
    (machine.roles[role] ?? []).flatMap((name) => {
      const profile = machine.profiles[name];
      return profile && accounts.includes(profile.account)
        ? [[profile.account, profile] as const]
        : [];
    }),
  );
  const areas = config.areas ?? [{ id: config.name }];
  const routes = (cases.length ? cases : [{ protocol: "", data: {} }]).map(({ protocol, data }) => {
    const text = (key: string) => (typeof data[key] === "string" ? data[key] : undefined);
    const project =
      binding.kind === "field" && binding.field === "project" ? binding.value : text("project");
    const area =
      config.projects?.find((p) => p.id === project)?.area ??
      text("area") ??
      (areas.length === 1 ? areas[0]?.id : undefined);
    const context: RouteContext = {
      role,
      project,
      area,
      topicKind: binding.kind === "case" && protocol === "conversation" ? text("kind") : undefined,
      estimatedLines:
        binding.kind === "case" &&
        typeof data["estimatedLines"] === "number" &&
        data["estimatedLines"] >= 0
          ? data["estimatedLines"]
          : undefined,
    };
    const route = resolveRoutingRule(config.routing, context);
    const order = route
      ? [route.prefer, ...(route.fallback ?? [])].flatMap((t) => {
          const profile = candidates.get(t.account);
          if (!profile || !accepts(profile, t)) return [];
          return [t.account];
        })
      : [...candidates.keys()];
    return new Set(
      order.filter((id) => {
        const entry = config.accounts?.find((a) => a.id === id);
        return (
          entry?.enabled !== false &&
          (entry?.allowedAreas === undefined ||
            (area !== undefined && entry.allowedAreas.includes(area)))
        );
      }),
    );
  });
  return [...(routes[0] ?? [])].filter((account) => routes.every((route) => route.has(account)));
}
