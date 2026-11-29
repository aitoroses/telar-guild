import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { AckDecl, MissAction, MissDataValue, MissPolicy } from "../../messages/index.ts";
import { validateSpecAgainstPublishedSchema } from "./schema-validate.ts";
import * as T from "./types.ts";

const dec = Schema.decodeUnknownSync;
export const specName: (v: string) => T.SpecName = dec(T.SpecName);
export const schemaName: (v: string) => T.SchemaName = dec(T.SchemaName);
export const protocolName: (v: string) => T.ProtocolName = dec(T.ProtocolName);
export const stateName: (v: string) => T.StateName = dec(T.StateName);
export const stepName: (v: string) => T.StepName = dec(T.StepName);
export const boundName: (v: string) => T.BoundName = dec(T.BoundName);
export const roleName: (v: string) => T.RoleName = dec(T.RoleName);
export const className: (v: string) => T.ClassName = dec(T.ClassName);
export const messageKindName: (v: string) => T.MessageKindName = dec(T.MessageKindName);
export const checkId: (v: string) => T.CheckId = dec(T.CheckId);
export const actionId: (v: string) => T.ActionId = dec(T.ActionId);
export const namespacedId: (v: string) => T.NamespacedId = dec(T.NamespacedId);
export const validatorId: (v: string) => T.ValidatorId = dec(T.ValidatorId);
export const positiveInt: (v: number) => T.PositiveInt = dec(T.PositiveInt);
export const finiteNumber: (v: number) => T.FiniteNumber = dec(T.FiniteNumber);
export const positiveNumber: (v: number) => T.PositiveNumber = dec(T.PositiveNumber);
export const rosterCap: (v: number) => T.RosterCap = dec(T.RosterCap);

const THEN = "then" as const;
type Rec<V> = Readonly<Record<string, V>>;
type NumOpts = {
  readonly brand?: string;
  readonly integer?: boolean;
  readonly min?: T.FiniteNumber;
  readonly max?: T.FiniteNumber;
  readonly exclusiveMin?: T.FiniteNumber;
  readonly exclusiveMax?: T.FiniteNumber;
};

export const stringSchema = (
  o?: T.SchemaAnnotations & {
    readonly brand?: string;
    readonly nonEmpty?: boolean;
    readonly maxLength?: T.PositiveInt;
    readonly validator?: T.ValidatorId;
  },
): T.TypeSchema => ({ kind: "string", ...o });
export const numberSchema = (o?: NumOpts): T.TypeSchema => ({ kind: "number", ...o });
export const booleanSchema = (o?: { readonly brand?: string }): T.TypeSchema => ({
  kind: "boolean",
  ...o,
});
export const literalSchema = (value: string | T.FiniteNumber | boolean): T.TypeSchema => ({
  kind: "literal",
  value,
});
export const enumSchema = (values: readonly [string, ...string[]]): T.TypeSchema => ({
  kind: "enum",
  values,
});
export const arraySchema = (
  item: T.TypeSchema,
  o?: { readonly nonEmpty?: boolean },
): T.TypeSchema => ({ kind: "array", item, ...o });
export const structSchema = (
  fields: Rec<T.StructFieldDecl>,
  o?: { readonly validator?: T.ValidatorId },
): T.TypeSchema => ({ kind: "struct", fields, ...o });
export const unionSchema = (tag: string, variants: Rec<T.TypeSchema>): T.TypeSchema => ({
  kind: "union",
  tag,
  variants,
});
export const refSchema = (schema: T.SchemaName): T.TypeSchema => ({ kind: "ref", schema });

export const fieldArg = (name: string): T.ArgValue => ({ $field: name });
export const answerArg = (name: string): T.ArgValue => ({ $answer: name });
export const literalArg = (value: T.JsonValue): T.ArgValue => ({ $literal: value });
export const seatArg = (part: "id" | "role"): T.ArgValue => ({ $seat: part });
export const causeArg = (part: "fact"): T.ArgValue => ({ $cause: part });
export const checkNeed = (check: T.CheckId, args: Rec<T.ArgValue>): T.NeedDecl => ({
  kind: "check",
  check,
  args,
});
export const boundRef = (ref: T.BoundName): T.BoundRef => ({ ref });
export const boundReachedNeed = (step: T.StepName): T.NeedDecl => ({
  kind: "bound-reached",
  step,
});
export const answerNeed = (
  roles: readonly [T.RoleName, ...T.RoleName[]],
  shape: T.SchemaName,
  variants?: readonly [string, ...string[]],
  seatLabel?: T.SeatLabelNeed,
): T.NeedDecl => ({
  kind: "answer",
  roles,
  shape,
  ...(variants !== undefined ? { variants } : {}),
  ...(seatLabel !== undefined ? { seatLabel } : {}),
});
export const authNeed = (cls: T.ClassName): T.NeedDecl => ({ kind: "authorization", class: cls });
export const authFromFieldNeed = (
  classFromCaseField: string,
  allowedClasses: readonly [T.ClassName, ...T.ClassName[]],
): T.NeedDecl => ({ kind: "authorization", classFromCaseField, allowedClasses });
export const childrenEndedNeed = (o: {
  readonly protocol?: T.ProtocolName;
  readonly where?: T.ChildFilterDecl;
  readonly allowEmpty: boolean;
}): T.NeedDecl => ({
  kind: "children",
  condition: "ended",
  allowEmpty: o.allowEmpty,
  ...(o.protocol !== undefined ? { protocol: o.protocol } : {}),
  ...(o.where !== undefined ? { where: o.where } : {}),
});
export const childrenEndedInNeed = (o: {
  readonly protocol?: T.ProtocolName;
  readonly state: T.StateName;
  readonly where?: T.ChildFilterDecl;
  readonly allowEmpty: boolean;
}): T.NeedDecl => ({
  kind: "children",
  condition: "ended-in",
  state: o.state,
  allowEmpty: o.allowEmpty,
  ...(o.protocol !== undefined ? { protocol: o.protocol } : {}),
  ...(o.where !== undefined ? { where: o.where } : {}),
});
export const viewPolicy = (
  view: T.ViewKind,
  o?: { readonly includePredecessor?: boolean },
): T.ViewPolicyDecl => ({ view, ...o });
export const classDecl = (
  i: Omit<T.ClassDecl, "requires" | "admitsImpossible"> & {
    readonly requires?: readonly T.CheckId[];
    readonly admitsImpossible?: boolean;
  },
): T.ClassDecl => ({
  ...i,
  requires: i.requires ?? [],
  admitsImpossible: i.admitsImpossible ?? false,
});
export const checkDecl = (input: T.SchemaName, evaluator?: T.EvaluatorId): T.CheckDecl => ({
  input,
  ...(evaluator !== undefined ? { evaluator } : {}),
});
function toJsonValue(value: unknown, at: string): T.JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`${at}: non-finite number`);
    return value;
  }
  if (Array.isArray(value)) return value.map((el, i) => toJsonValue(el, `${at}[${i}]`));
  if (Predicate.isObject(value)) {
    const entries: [string, T.JsonValue][] = [];
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      entries.push([k, toJsonValue(v, `${at}.${k}`)]);
    }
    return Object.fromEntries(entries);
  }
  throw new TypeError(`${at}: unsupported JSON literal`);
}

function lowerMissArg(arg: MissDataValue, key: string): T.MissArgDecl {
  return "$message" in arg
    ? { $message: arg.$message }
    : { $literal: toJsonValue(arg.$literal, `dataMap.${key}`) };
}

function lowerMissAction(action: MissAction): T.MissActionDecl {
  if (action["_tag"] === "Redeliver") return { kind: "redeliver" };
  return {
    kind: "open",
    protocol: protocolName(action.protocol),
    forRole: roleName(action.forRole),
    dataMap: Object.fromEntries(
      Object.entries(action.dataMap).map(([k, v]) => [k, lowerMissArg(v, k)]),
    ),
  };
}

function lowerMissPolicy(policy: MissPolicy): readonly [T.MissActionDecl, ...T.MissActionDecl[]] {
  const [first, ...rest] = policy;
  return [lowerMissAction(first), ...rest.map(lowerMissAction)];
}

export function lowerAckDecl(ack: AckDecl): T.SpecAckDecl {
  if (ack.kind === "none") return { kind: "none" };
  if (ack.kind === "read") {
    return {
      kind: "read",
      within: positiveInt(ack.within),
      onMiss: lowerMissPolicy(ack.onMiss),
    };
  }
  return {
    kind: "answer",
    shape: schemaName(ack.shape),
    within: positiveInt(ack.within),
    onMiss: lowerMissPolicy(ack.onMiss),
  };
}

export const messageDecl = (i: {
  readonly payload: T.SchemaName;
  readonly template: string;
  readonly ack: T.SpecAckDecl;
}): T.MessageDecl => ({ payload: i.payload, template: i.template, ack: i.ack });
export const stepDecl = (
  i: Omit<T.StepDecl, "needs" | "then"> & {
    readonly needs?: readonly T.NeedDecl[];
    readonly then?: readonly T.EffectDecl[];
  },
): T.StepDecl => ({ ...i, needs: i.needs ?? [], [THEN]: i.then ?? [] });
export const protocolDecl = (
  i: Omit<T.ProtocolDecl, "children"> & { readonly children?: readonly T.ProtocolName[] },
): T.ProtocolDecl => ({ ...i, children: i.children ?? [] });
export const rosterDecl = (
  i: Omit<T.RosterDecl, "grants"> & { readonly grants?: Rec<T.JsonValue> },
): T.RosterDecl => ({ ...i, grants: i.grants ?? {} });

export type SpecInput = Omit<T.TelarSpecV1, "format" | "checks" | "actions" | "messages"> & {
  readonly checks?: Rec<T.CheckDecl>;
  readonly actions?: Rec<T.ActionDecl>;
  readonly messages?: Rec<T.MessageDecl>;
};

export function defineSpec(i: SpecInput): T.TelarSpecV1 {
  const spec: T.TelarSpecV1 = {
    ...i,
    format: "telar.spec/1",
    checks: i.checks ?? {},
    actions: i.actions ?? {},
    messages: i.messages ?? {},
  };
  validateSpecAgainstPublishedSchema(spec);
  return spec;
}
