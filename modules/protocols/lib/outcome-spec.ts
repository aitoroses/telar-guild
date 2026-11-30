import {
  compile,
  defineClass,
  installation,
  role,
  type AnyAuthClass,
  type AnyProtocol,
  type AnyRole,
  type Role,
} from "telar/spec";
import { withRungLabels } from "telar/std";
import type { GuildRole } from "../../primitives/index.ts";
import { GUILD_CLASSES, type GuildClass } from "./classes.ts";
import { GUILD_ROLES } from "./roles.ts";
import { validateSpecAgainstPublishedSchema } from "./schema-validate.ts";
import type { OutcomeJudgments } from "./sizing.ts";
import type { CheckDecl, ProtocolDecl, SeatLabelsDecl, TypeSchema } from "./types.ts";

const user: Role<"user"> = role("user", GUILD_ROLES.user);
const chiefOfStaff: Role<"chief-of-staff"> = role("chief-of-staff", GUILD_ROLES["chief-of-staff"]);
const lead: Role<"lead"> = role("lead", GUILD_ROLES.lead);
const builder: Role<"builder"> = role("builder", GUILD_ROLES.builder);
const verifier: Role<"verifier"> = role("verifier", GUILD_ROLES.verifier);
const architect: Role<"architect"> = role("architect", GUILD_ROLES.architect);
const reviewer: Role<"reviewer"> = role("reviewer", GUILD_ROLES.reviewer);
const roles = [user, chiefOfStaff, lead, builder, verifier, architect, reviewer];
const rolesByName = new Map<string, AnyRole>(roles.map((entry) => [entry.name, entry]));

function guildRole(name: string): AnyRole {
  const entry = rolesByName.get(name);
  if (entry === undefined) throw new Error(`Unknown outcome role ${name}`);
  return entry;
}

function outcomeClass(name: GuildClass): AnyAuthClass {
  const decl = GUILD_CLASSES[name];
  const [first, ...rest] = decl.authorizedRoles;
  return defineClass(name, {
    authorized: [guildRole(first), ...rest.map(guildRole)],
    delegatedWhenAway: decl.delegatedWhenAway?.map(({ role: delegate, forRole }) => ({
      role: guildRole(delegate),
      for: guildRole(forRole),
    })),
    admitsImpossible: decl.admitsImpossible,
  });
}

export interface OutcomeSeats {
  readonly user: typeof user;
  readonly chiefOfStaff: typeof chiefOfStaff;
  readonly lead: typeof lead;
  readonly builder: typeof builder;
  readonly verifier: typeof verifier;
  readonly architect: typeof architect;
  readonly reviewer: typeof reviewer;
  readonly go: AnyAuthClass;
  readonly merge: AnyAuthClass;
  readonly acceptRegression: AnyAuthClass;
  readonly decideAsUser: AnyAuthClass;
}

export const outcomeSeats: OutcomeSeats = {
  user,
  chiefOfStaff,
  lead,
  builder,
  verifier,
  architect,
  reviewer,
  go: outcomeClass("go"),
  merge: outcomeClass("merge"),
  acceptRegression: outcomeClass("accept-regression"),
  decideAsUser: outcomeClass("decide-as-user"),
};

export interface CompiledOutcome {
  readonly protocol: ProtocolDecl;
  readonly protocols: Readonly<Record<string, ProtocolDecl>>;
  readonly schemas: Readonly<Record<string, TypeSchema>>;
  readonly checks: Readonly<Record<string, CheckDecl>>;
  readonly roleSeatLabels: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
}

export function compileOutcome(outcome: AnyProtocol, judgments: OutcomeJudgments): CompiledOutcome {
  const { go, merge, acceptRegression, decideAsUser } = outcomeSeats;
  const compiledRoles: AnyRole[] = roles.map((entry) => {
    const labels = judgments.rungLabels[entry.name];
    return labels !== undefined ? withRungLabels(entry, labels) : entry;
  });
  const compiled = compile(
    installation({
      name: "guild",
      governedBy: decideAsUser,
      roles: compiledRoles,
      classes: [go, merge, acceptRegression, decideAsUser],
      root: outcome,
      protocols: [outcome, ...judgments.protocols],
      roster: { seating: {}, caps: {} },
    }),
  );
  // Share the wire format with the protocols that still use guild's branded types.
  validateSpecAgainstPublishedSchema(compiled);
  const protocol = compiled.protocols[outcome.name];
  if (protocol === undefined) throw new Error(`Missing compiled protocol ${outcome.name}`);
  const roleSeatLabels: Partial<Record<GuildRole, SeatLabelsDecl>> = {};
  for (const [roleName, labels] of Object.entries(judgments.rungLabels)) {
    if (roleName === "reviewer" || roleName === "architect" || roleName === "user") {
      roleSeatLabels[roleName] = { rung: labels };
    }
  }
  return {
    protocol,
    protocols: compiled.protocols,
    schemas: compiled.schemas,
    checks: compiled.checks,
    roleSeatLabels,
  };
}
