import {
  defineClass,
  guide,
  role,
  type AnyAuthClass,
  type AnyRole,
  type AuthClass,
  type Role,
  type RoleBindingDecl,
  type RoleDecl,
} from "telar/spec";
import type { DecisionClass } from "../../messages/index.ts";
import type { GuildRole } from "../../primitives/index.ts";

export function guildRoleName(r: GuildRole): GuildRole {
  return r;
}

export const GUILD_ROLES: Readonly<Record<GuildRole, RoleDecl>> = Object.freeze({
  user: { view: "all" },
  "chief-of-staff": { view: "all" },
  area: { view: "lineage" },
  "area-architect": { view: "lineage" },
  topic: { view: "lineage" },
  lead: { view: "lineage" },
  builder: { view: "lineage" },
  verifier: { view: "blind" },
  reviewer: { view: "blind" },
  architect: { view: "lineage" },
  maintainer: { view: "all" },
});

export const user: Role<"user"> = role("user", { view: "all" });
export const chiefOfStaff: Role<"chief-of-staff"> = role("chief-of-staff", {
  view: "all",
  guide: guide`You are the User's counterpart. When the User asks for work in plain language, inspect your debts with telar show: if no matching conversation is open, answer OpenTopic on the area case, then immediately answer Order on the newly opened conversation to start the outcome. Bring each user decision as a Brief, and answer lead escalations.`,
});
export const area: Role<"area"> = role("area", {
  view: "lineage",
  guide: guide`You hold one area's context for as long as the area lives. Open a topic when the User asks for one, or when a need has no home.`,
});
export const areaArchitect: Role<"area-architect"> = role("area-architect", {
  view: "lineage",
  guide: guide`You answer for quality and order across one area.`,
});
export const topic: Role<"topic"> = role("topic", {
  view: "lineage",
  guide: guide`You hold one conversation with the User. Keep to its doneWhen.`,
});
export const lead: Role<"lead"> = role("lead", {
  view: "lineage",
  guide: guide`Read the architect's design, then give the go, or reopen it with findings. Read the reviewer's reading of the result, then accept or reopen. If the required readings answered Ready with only non-blocking notes, answer Accept; do not spend Reopen on non-blocking polish. Reserve Reopen for blocking defects or a Reopen reading.`,
});
export const builder: Role<"builder"> = role("builder", {
  view: "lineage",
  guide: guide`Build the change from the architect's design. Do not redesign it.`,
});
export const verifier: Role<"verifier"> = role("verifier", { view: "blind" });
export const reviewer: Role<"reviewer"> = role("reviewer", { view: "blind" });
export const architect: Role<"architect"> = role("architect", {
  view: "lineage",
  guide: guide`Write the outcome's design: what it builds and removes, the plan and its size, so the builder builds from it without designing. You are persistent for this project. Run git fetch origin and inspect origin/main before designing so every file:line citation matches current main.`,
});
export const maintainer: Role<"maintainer"> = role("maintainer", { view: "all" });

export const guildRoles: readonly AnyRole[] = [
  user,
  chiefOfStaff,
  area,
  areaArchitect,
  topic,
  lead,
  builder,
  verifier,
  reviewer,
  architect,
  maintainer,
];

export const AREA_PROTOCOL_NAME = "area";

export const GUILD_ROLE_BINDINGS: Readonly<
  Record<GuildRole, RoleBindingDecl<string, typeof AREA_PROTOCOL_NAME>>
> = Object.freeze({
  user: { by: "all" },
  "chief-of-staff": { by: "all" },
  area: { by: "ancestor", protocol: AREA_PROTOCOL_NAME },
  "area-architect": { by: "ancestor", protocol: AREA_PROTOCOL_NAME },
  topic: { by: "case" },
  lead: { by: "field", field: "project" },
  builder: { by: "case" },
  verifier: { by: "case" },
  reviewer: { by: "case" },
  architect: { by: "field", field: "project" },
  maintainer: { by: "all" },
});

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
