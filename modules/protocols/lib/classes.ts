import type { GuildRole } from "../../primitives/index.ts";
import { classDecl, className } from "./builder.ts";
import { guildRoleName } from "./roles.ts";
import type { CheckId, ClassDecl, ClassName } from "./types.ts";

export const RESERVED_CLASS_NAMES = ["money", "credentials", "people", "irreversible"] as const;
export type ReservedClass = (typeof RESERVED_CLASS_NAMES)[number];

export type NonReservedClass = "decide-as-user";
export type GuildClass =
  | NonReservedClass
  | ReservedClass
  | "work"
  | "go"
  | "merge"
  | "accept-regression";

export function guildClassName(cls: GuildClass): ClassName {
  return className(cls);
}

export function defineReservedClass(input: {
  readonly authorizedRoles: readonly [GuildRole, ...GuildRole[]];
  readonly requires?: readonly CheckId[];
  readonly admitsImpossible?: boolean;
  readonly delegatedWhenAway?: never;
}): ClassDecl {
  if ("delegatedWhenAway" in input && input.delegatedWhenAway !== undefined) {
    throw new Error("Reserved classes forbid delegatedWhenAway");
  }
  const [first, ...rest] = input.authorizedRoles;
  return classDecl({
    authorizedRoles: [guildRoleName(first), ...rest.map(guildRoleName)],
    ...(input.requires !== undefined ? { requires: input.requires } : {}),
    ...(input.admitsImpossible !== undefined ? { admitsImpossible: input.admitsImpossible } : {}),
  });
}

export function defineDelegatedClass(input: {
  readonly authorizedRoles: readonly [GuildRole, ...GuildRole[]];
  readonly delegatedWhenAway: readonly {
    readonly role: GuildRole;
    readonly forRole: GuildRole;
  }[];
  readonly requires?: readonly CheckId[];
  readonly admitsImpossible?: boolean;
}): ClassDecl {
  const [first, ...rest] = input.authorizedRoles;
  return classDecl({
    authorizedRoles: [guildRoleName(first), ...rest.map(guildRoleName)],
    delegatedWhenAway: input.delegatedWhenAway.map((d) => ({
      role: guildRoleName(d.role),
      forRole: guildRoleName(d.forRole),
    })),
    ...(input.requires !== undefined ? { requires: input.requires } : {}),
    ...(input.admitsImpossible !== undefined ? { admitsImpossible: input.admitsImpossible } : {}),
  });
}

export const GUILD_CLASSES: Readonly<Record<GuildClass, ClassDecl>> = Object.freeze({
  "decide-as-user": defineDelegatedClass({
    authorizedRoles: ["user"],
    delegatedWhenAway: [{ role: "chief-of-staff", forRole: "user" }],
  }),
  money: defineReservedClass({ authorizedRoles: ["user"] }),
  credentials: defineReservedClass({ authorizedRoles: ["user"] }),
  people: defineReservedClass({ authorizedRoles: ["user"] }),
  irreversible: defineReservedClass({ authorizedRoles: ["user"] }),
  work: classDecl({
    authorizedRoles: [
      guildRoleName("user"),
      guildRoleName("chief-of-staff"),
      guildRoleName("lead"),
      guildRoleName("maintainer"),
    ],
  }),
  go: classDecl({
    authorizedRoles: [guildRoleName("lead"), guildRoleName("user")],
  }),
  merge: classDecl({
    authorizedRoles: [guildRoleName("lead"), guildRoleName("user")],
  }),
  "accept-regression": classDecl({
    authorizedRoles: [guildRoleName("lead"), guildRoleName("user")],
  }),
});
