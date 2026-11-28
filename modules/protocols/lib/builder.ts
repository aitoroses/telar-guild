import * as Schema from "effect/Schema";
import {
  ActionId,
  CheckId,
  ClassName,
  FiniteNumber,
  MessageKindName,
  PositiveInt,
  PositiveNumber,
  ProtocolName,
  RoleName,
  RosterCap,
  SchemaName,
  SpecName,
  StateName,
  StepName,
  ValidatorId,
  type ActionDecl,
  type ArgValue,
  type CheckDecl,
  type ClassDecl,
  type EffectDecl,
  type JsonValue,
  type MessageDecl,
  type NeedDecl,
  type ProtocolDecl,
  type RoleDecl,
  type RosterDecl,
  type StepDecl,
  type StructFieldDecl,
  type TelarSpecV1,
  type TypeSchema,
  type ViewKind,
  type ViewPolicyDecl,
} from "./types.ts";

export const specName: (value: string) => SpecName = Schema.decodeUnknownSync(SpecName);
export const schemaName: (value: string) => SchemaName = Schema.decodeUnknownSync(SchemaName);
export const protocolName: (value: string) => ProtocolName = Schema.decodeUnknownSync(ProtocolName);
export const stateName: (value: string) => StateName = Schema.decodeUnknownSync(StateName);
export const stepName: (value: string) => StepName = Schema.decodeUnknownSync(StepName);
export const roleName: (value: string) => RoleName = Schema.decodeUnknownSync(RoleName);
export const className: (value: string) => ClassName = Schema.decodeUnknownSync(ClassName);
export const messageKindName: (value: string) => MessageKindName =
  Schema.decodeUnknownSync(MessageKindName);
export const checkId: (value: string) => CheckId = Schema.decodeUnknownSync(CheckId);
export const actionId: (value: string) => ActionId = Schema.decodeUnknownSync(ActionId);
export const validatorId: (value: string) => ValidatorId = Schema.decodeUnknownSync(ValidatorId);
export const positiveInt: (value: number) => PositiveInt = Schema.decodeUnknownSync(PositiveInt);
export const finiteNumber: (value: number) => FiniteNumber = Schema.decodeUnknownSync(FiniteNumber);
export const positiveNumber: (value: number) => PositiveNumber =
  Schema.decodeUnknownSync(PositiveNumber);
export const rosterCap: (value: number) => RosterCap = Schema.decodeUnknownSync(RosterCap);

const THEN_FIELD = "then" as const;

function checkKeys<T>(
  record: Readonly<Record<string, T>>,
  parse: (key: string) => string,
): Readonly<Record<string, T>> {
  for (const key of Object.keys(record)) {
    parse(key);
  }
  return record;
}

export const stringSchema = (options?: {
  readonly brand?: string;
  readonly nonEmpty?: boolean;
}): TypeSchema => ({ kind: "string", ...options });
export const numberSchema = (options?: {
  readonly brand?: string;
  readonly integer?: boolean;
  readonly min?: FiniteNumber;
  readonly max?: FiniteNumber;
}): TypeSchema => ({ kind: "number", ...options });
export const booleanSchema = (options?: { readonly brand?: string }): TypeSchema => ({
  kind: "boolean",
  ...options,
});
export const literalSchema = (value: string | FiniteNumber | boolean): TypeSchema => ({
  kind: "literal",
  value,
});
export const enumSchema = (values: readonly [string, ...string[]]): TypeSchema => ({
  kind: "enum",
  values,
});
export const arraySchema = (
  item: TypeSchema,
  options?: { readonly nonEmpty?: boolean },
): TypeSchema => ({ kind: "array", item, ...options });
export const structSchema = (
  fields: Readonly<Record<string, StructFieldDecl>>,
  options?: { readonly validator?: ValidatorId },
): TypeSchema => ({ kind: "struct", fields, ...options });
export const unionSchema = (
  tag: string,
  variants: Readonly<Record<string, TypeSchema>>,
): TypeSchema => ({ kind: "union", tag, variants });
export const refSchema = (schema: SchemaName): TypeSchema => ({ kind: "ref", schema });

export const fieldArg = (name: string): ArgValue => ({ $field: name });
export const answerArg = (name: string): ArgValue => ({ $answer: name });
export const literalArg = (value: JsonValue): ArgValue => ({ $literal: value });
export const checkNeed = (check: CheckId, args: Readonly<Record<string, ArgValue>>): NeedDecl => ({
  kind: "check",
  check,
  args,
});
export const viewPolicy = (
  view: ViewKind,
  options?: { readonly includePredecessor?: boolean },
): ViewPolicyDecl => ({ view, ...options });

export function classDecl(
  input: Omit<ClassDecl, "requires" | "admitsImpossible"> & {
    readonly requires?: readonly CheckId[];
    readonly admitsImpossible?: boolean;
  },
): ClassDecl {
  return {
    ...input,
    requires: input.requires ?? [],
    admitsImpossible: input.admitsImpossible ?? false,
  };
}
export const checkDecl = (input: SchemaName): CheckDecl => ({ input });
export const messageDecl = (input: {
  readonly payload: SchemaName;
  readonly template: string;
}): MessageDecl => ({ payload: input.payload, template: input.template, ack: { kind: "none" } });
export function stepDecl(
  input: Omit<StepDecl, "needs" | "then"> & {
    readonly needs?: readonly NeedDecl[];
    readonly then?: readonly EffectDecl[];
  },
): StepDecl {
  return { ...input, needs: input.needs ?? [], [THEN_FIELD]: input.then ?? [] };
}
export function protocolDecl(
  input: Omit<ProtocolDecl, "children"> & { readonly children?: readonly ProtocolName[] },
): ProtocolDecl {
  if (input.roleViews !== undefined) {
    checkKeys(input.roleViews, roleName);
  }
  return { ...input, children: input.children ?? [] };
}
export function rosterDecl(
  input: Omit<RosterDecl, "grants"> & { readonly grants?: Readonly<Record<string, JsonValue>> },
): RosterDecl {
  checkKeys(input.seating, roleName);
  for (const cap of Object.values(input.caps)) {
    rosterCap(cap);
  }
  if (input.spendCapUsd !== undefined) {
    positiveNumber(input.spendCapUsd);
  }
  return { ...input, grants: input.grants ?? {} };
}
export function defineSpec(input: {
  readonly profile?: "m1";
  readonly name: SpecName;
  readonly governedBy: ClassName;
  readonly schemas: Readonly<Record<string, TypeSchema>>;
  readonly classes: Readonly<Record<string, ClassDecl>>;
  readonly roles: Readonly<Record<string, RoleDecl>>;
  readonly checks?: Readonly<Record<string, CheckDecl>>;
  readonly actions?: Readonly<Record<string, ActionDecl>>;
  readonly messages?: Readonly<Record<string, MessageDecl>>;
  readonly root: ProtocolName;
  readonly protocols: Readonly<Record<string, ProtocolDecl>>;
  readonly roster: RosterDecl;
}): TelarSpecV1 {
  return {
    format: "telar.spec/1",
    ...(input.profile !== undefined ? { profile: input.profile } : {}),
    name: input.name,
    governedBy: input.governedBy,
    schemas: checkKeys(input.schemas, schemaName),
    classes: checkKeys(input.classes, className),
    roles: checkKeys(input.roles, roleName),
    checks: checkKeys(input.checks ?? {}, checkId),
    actions: checkKeys(input.actions ?? {}, actionId),
    messages: checkKeys(input.messages ?? {}, messageKindName),
    root: input.root,
    protocols: checkKeys(input.protocols, protocolName),
    roster: input.roster,
  };
}
