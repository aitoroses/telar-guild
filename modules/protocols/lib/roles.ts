import {
  defineClass,
  role,
  type AnyAuthClass,
  type AnyRole,
  type AuthClass,
  type Role,
} from "telar/spec";
import type { DecisionClass } from "../../messages/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import { roleName, viewPolicy } from "./builder.ts";
import type { RoleDecl, RoleName } from "./types.ts";

export const SEAT_LABEL_KEYS: {
  readonly runtime: "runtime";
  readonly model: "model";
  readonly account: "account";
} = Object.freeze({
  runtime: "runtime",
  model: "model",
  account: "account",
});
export type SeatLabelKey = (typeof SEAT_LABEL_KEYS)[keyof typeof SEAT_LABEL_KEYS];

export function guildRoleName(r: GuildRole): RoleName {
  return roleName(r);
}

export const GUILD_ROLES: Readonly<Record<GuildRole, RoleDecl>> = Object.freeze({
  user: viewPolicy("all"),
  "chief-of-staff": viewPolicy("all"),
  lead: viewPolicy("lineage"),
  builder: viewPolicy("lineage"),
  verifier: viewPolicy("blind"),
  reviewer: viewPolicy("blind"),
  architect: viewPolicy("all"),
  maintainer: viewPolicy("all"),
});

export const user: Role<"user"> = role("user", { view: "all" });
export const chiefOfStaff: Role<"chief-of-staff"> = role("chief-of-staff", { view: "all" });
export const lead: Role<"lead"> = role("lead", { view: "lineage" });
export const builder: Role<"builder"> = role("builder", { view: "lineage" });
export const verifier: Role<"verifier"> = role("verifier", { view: "blind" });
export const reviewer: Role<"reviewer"> = role("reviewer", { view: "blind" });
export const architect: Role<"architect"> = role("architect", { view: "all" });
export const maintainer: Role<"maintainer"> = role("maintainer", { view: "all" });

export const guildRoles: readonly AnyRole[] = [
  user,
  chiefOfStaff,
  lead,
  builder,
  verifier,
  reviewer,
  architect,
  maintainer,
];

export const decideAsUser: AuthClass<"decide-as-user"> = defineClass("decide-as-user", {
  authorized: [user],
  delegatedWhenAway: [{ role: chiefOfStaff, for: user }],
});
export const money: AuthClass<"money"> = defineClass("money", { authorized: [user] });
export const credentials: AuthClass<"credentials"> = defineClass("credentials", {
  authorized: [user],
});
export const people: AuthClass<"people"> = defineClass("people", { authorized: [user] });
export const irreversible: AuthClass<"irreversible"> = defineClass("irreversible", {
  authorized: [user],
});
export const work: AuthClass<"work"> = defineClass("work", {
  authorized: [user, chiefOfStaff, lead, maintainer],
});
export const go: AuthClass<"go"> = defineClass("go", { authorized: [lead, user] });
export const merge: AuthClass<"merge"> = defineClass("merge", { authorized: [lead, user] });
export const acceptRegression: AuthClass<"accept-regression"> = defineClass("accept-regression", {
  authorized: [lead, user],
});

export const decisionClasses: readonly [
  AuthClass<"decide-as-user">,
  ...AuthClass<DecisionClass>[],
] = [decideAsUser, money, credentials, people, irreversible];

export const guildClasses: readonly AnyAuthClass[] = [
  ...decisionClasses,
  work,
  go,
  merge,
  acceptRegression,
];
