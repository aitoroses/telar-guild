import type { ClassDecl } from "telar/spec";
import type { GuildRole } from "../../primitives/index.ts";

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

export function guildClassName(cls: GuildClass): GuildClass {
  return cls;
}

export function defineReservedClass(input: {
  readonly authorizedRoles: readonly [GuildRole, ...GuildRole[]];
  readonly requires?: readonly string[];
  readonly admitsImpossible?: boolean;
  readonly delegatedWhenAway?: never;
}): ClassDecl {
  if ("delegatedWhenAway" in input && input.delegatedWhenAway !== undefined) {
    throw new Error("Reserved classes forbid delegatedWhenAway");
  }
  return {
    authorizedRoles: input.authorizedRoles,
    requires: input.requires ?? [],
    admitsImpossible: input.admitsImpossible ?? false,
  };
}

export function defineDelegatedClass(input: {
  readonly authorizedRoles: readonly [GuildRole, ...GuildRole[]];
  readonly delegatedWhenAway: readonly {
    readonly role: GuildRole;
    readonly forRole: GuildRole;
  }[];
  readonly requires?: readonly string[];
  readonly admitsImpossible?: boolean;
}): ClassDecl {
  return {
    authorizedRoles: input.authorizedRoles,
    delegatedWhenAway: input.delegatedWhenAway,
    requires: input.requires ?? [],
    admitsImpossible: input.admitsImpossible ?? false,
  };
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
  work: {
    authorizedRoles: ["user", "chief-of-staff", "lead", "maintainer"],
    requires: [],
    admitsImpossible: false,
  },
  go: { authorizedRoles: ["lead", "user"], requires: [], admitsImpossible: false },
  merge: { authorizedRoles: ["lead", "user"], requires: [], admitsImpossible: false },
  "accept-regression": { authorizedRoles: ["lead", "user"], requires: [], admitsImpossible: false },
});
