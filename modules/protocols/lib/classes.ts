import type { ClassDecl, EvidenceDelegationDecl } from "telar/spec";
import type { GuildRole } from "../../primitives/index.ts";

export const RESERVED_CLASS_NAMES = ["money", "credentials", "people", "irreversible"] as const;
export type ReservedClass = (typeof RESERVED_CLASS_NAMES)[number];

export type NonReservedClass = "decide-as-user";
export type GuildClass =
  | NonReservedClass
  | ReservedClass
  | "approve-improvement"
  | "work"
  | "go"
  | "merge"
  | "accept-regression";

export function guildClassName(cls: GuildClass): GuildClass {
  return cls;
}

export const RESERVED_EVIDENCE_DELEGATION: readonly [EvidenceDelegationDecl] = Object.freeze([
  Object.freeze({
    role: "chief-of-staff",
    forRole: "user",
    field: "decisions/*/evidence",
    kinds: ["user-message"] as const,
  }),
]);

export function defineReservedClass(input: {
  readonly authorizedRoles: readonly [GuildRole, ...GuildRole[]];
  readonly delegatedWithEvidence?: readonly EvidenceDelegationDecl[];
  readonly requires?: readonly string[];
  readonly admitsImpossible?: boolean;
  readonly delegatedWhenAway?: never;
}): ClassDecl {
  if ("delegatedWhenAway" in input && input.delegatedWhenAway !== undefined) {
    throw new Error("Reserved classes forbid delegatedWhenAway");
  }
  return {
    authorizedRoles: input.authorizedRoles,
    ...(input.delegatedWithEvidence !== undefined
      ? { delegatedWithEvidence: input.delegatedWithEvidence }
      : {}),
    requires: input.requires ?? [],
    admitsImpossible: input.admitsImpossible ?? false,
  };
}

export const GUILD_CLASSES: Readonly<Record<GuildClass, ClassDecl>> = Object.freeze({
  "decide-as-user": {
    authorizedRoles: ["chief-of-staff", "user"],
    requires: [],
    admitsImpossible: false,
  },
  money: defineReservedClass({
    authorizedRoles: ["user"],
    delegatedWithEvidence: RESERVED_EVIDENCE_DELEGATION,
  }),
  credentials: defineReservedClass({
    authorizedRoles: ["user"],
    delegatedWithEvidence: RESERVED_EVIDENCE_DELEGATION,
  }),
  people: defineReservedClass({
    authorizedRoles: ["user"],
    delegatedWithEvidence: RESERVED_EVIDENCE_DELEGATION,
  }),
  irreversible: defineReservedClass({
    authorizedRoles: ["user"],
    delegatedWithEvidence: RESERVED_EVIDENCE_DELEGATION,
  }),
  "approve-improvement": defineReservedClass({
    authorizedRoles: ["user"],
    delegatedWithEvidence: RESERVED_EVIDENCE_DELEGATION,
  }),
  work: {
    authorizedRoles: ["user", "chief-of-staff", "lead"],
    requires: [],
    admitsImpossible: false,
  },
  go: { authorizedRoles: ["lead", "user"], requires: [], admitsImpossible: false },
  merge: { authorizedRoles: ["lead", "user"], requires: [], admitsImpossible: false },
  "accept-regression": { authorizedRoles: ["lead", "user"], requires: [], admitsImpossible: false },
});
