import * as Schema from "effect/Schema";

const IDENTIFIER_PATTERN: RegExp = /^[a-z][a-z0-9-]*$/;
const NAMESPACED_OR_ID_PATTERN: RegExp = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)?$/;
const SHA256_HEX_PATTERN: RegExp = /^[0-9a-f]{64}$/;
const VALIDATOR_ID_PATTERN: RegExp =
  /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*\/[a-z][a-z0-9-]*\/[1-9][0-9]*$/;

type BrandedStr<B extends string> = Schema.brand<Schema.String, B>;

export const IdentifierString: Schema.String = Schema.String.pipe(
  Schema.check(Schema.isPattern(IDENTIFIER_PATTERN)),
);
export const NamespacedOrIdString: Schema.String = Schema.String.pipe(
  Schema.check(Schema.isPattern(NAMESPACED_OR_ID_PATTERN)),
);

export const SpecName: BrandedStr<"SpecName"> = IdentifierString.pipe(Schema.brand("SpecName"));
export type SpecName = typeof SpecName.Type;
export const SchemaName: BrandedStr<"SchemaName"> = IdentifierString.pipe(
  Schema.brand("SchemaName"),
);
export type SchemaName = typeof SchemaName.Type;
export const ProtocolName: BrandedStr<"ProtocolName"> = IdentifierString.pipe(
  Schema.brand("ProtocolName"),
);
export type ProtocolName = typeof ProtocolName.Type;
export const StateName: BrandedStr<"StateName"> = IdentifierString.pipe(Schema.brand("StateName"));
export type StateName = typeof StateName.Type;
export const StepName: BrandedStr<"StepName"> = IdentifierString.pipe(Schema.brand("StepName"));
export type StepName = typeof StepName.Type;
export const RoleName: BrandedStr<"RoleName"> = IdentifierString.pipe(Schema.brand("RoleName"));
export type RoleName = typeof RoleName.Type;
export const ClassName: BrandedStr<"ClassName"> = IdentifierString.pipe(Schema.brand("ClassName"));
export type ClassName = typeof ClassName.Type;
export const MessageKindName: BrandedStr<"MessageKindName"> = IdentifierString.pipe(
  Schema.brand("MessageKindName"),
);
export type MessageKindName = typeof MessageKindName.Type;
export const CheckId: BrandedStr<"CheckId"> = NamespacedOrIdString.pipe(Schema.brand("CheckId"));
export type CheckId = typeof CheckId.Type;
export const ActionId: BrandedStr<"ActionId"> = NamespacedOrIdString.pipe(Schema.brand("ActionId"));
export type ActionId = typeof ActionId.Type;
export const Sha256Hex: BrandedStr<"Sha256Hex"> = Schema.String.pipe(
  Schema.check(Schema.isPattern(SHA256_HEX_PATTERN)),
  Schema.brand("Sha256Hex"),
);
export type Sha256Hex = typeof Sha256Hex.Type;
export const ValidatorId: BrandedStr<"ValidatorId"> = Schema.String.pipe(
  Schema.check(Schema.isPattern(VALIDATOR_ID_PATTERN)),
  Schema.brand("ValidatorId"),
);
export type ValidatorId = typeof ValidatorId.Type;
export const PositiveInt: Schema.brand<typeof Schema.Int, "PositiveInt"> = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  Schema.brand("PositiveInt"),
);
export type PositiveInt = typeof PositiveInt.Type;
export const FiniteNumber: Schema.brand<typeof Schema.Finite, "FiniteNumber"> = Schema.Finite.pipe(
  Schema.brand("FiniteNumber"),
);
export type FiniteNumber = typeof FiniteNumber.Type;
export const PositiveNumber: Schema.brand<typeof Schema.Finite, "PositiveNumber"> =
  Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)), Schema.brand("PositiveNumber"));
export type PositiveNumber = typeof PositiveNumber.Type;
export const RosterCap: Schema.brand<typeof Schema.Finite, "RosterCap"> = Schema.Finite.pipe(
  Schema.check(Schema.isGreaterThan(0)),
  Schema.check(Schema.isLessThanOrEqualTo(1)),
  Schema.brand("RosterCap"),
);
export type RosterCap = typeof RosterCap.Type;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}
export interface StructFieldDecl {
  readonly schema: TypeSchema;
  readonly optional?: true;
}

export type TypeSchema =
  | { readonly kind: "string"; readonly brand?: string; readonly nonEmpty?: boolean }
  | {
      readonly kind: "number";
      readonly brand?: string;
      readonly integer?: boolean;
      readonly min?: FiniteNumber;
      readonly max?: FiniteNumber;
    }
  | { readonly kind: "boolean"; readonly brand?: string }
  | { readonly kind: "literal"; readonly value: string | FiniteNumber | boolean }
  | { readonly kind: "enum"; readonly values: readonly [string, ...string[]] }
  | { readonly kind: "array"; readonly item: TypeSchema; readonly nonEmpty?: boolean }
  | {
      readonly kind: "struct";
      readonly fields: Readonly<Record<string, StructFieldDecl>>;
      readonly validator?: ValidatorId;
    }
  | {
      readonly kind: "union";
      readonly tag: string;
      readonly variants: Readonly<Record<string, TypeSchema>>;
    }
  | { readonly kind: "ref"; readonly schema: SchemaName };

export interface DelegationDecl {
  readonly role: RoleName;
  readonly forRole: RoleName;
}
export interface ClassDecl {
  readonly authorizedRoles: readonly [RoleName, ...RoleName[]];
  readonly delegatedWhenAway?: readonly DelegationDecl[];
  readonly requires: readonly CheckId[];
  readonly admitsImpossible: boolean;
}
export type ViewKind = "lineage" | "blind" | "all";
export interface ViewPolicyDecl {
  readonly view: ViewKind;
  readonly includePredecessor?: boolean;
}
export type RoleDecl = ViewPolicyDecl;
export interface CheckDecl {
  readonly input: SchemaName;
}
export interface ActionDecl {
  readonly input: SchemaName;
  readonly output: SchemaName;
  readonly class?: ClassName;
  readonly revert?: ActionId;
  readonly release?: ActionId;
  readonly reversible?: boolean;
}
export interface MessageDecl {
  readonly payload: SchemaName;
  readonly template: string;
  readonly ack: { readonly kind: "none" };
}
export type ArgValue =
  | { readonly $field: string }
  | { readonly $answer: string }
  | { readonly $literal: JsonValue };

export type NeedDecl =
  | {
      readonly kind: "check";
      readonly check: CheckId;
      readonly args: Readonly<Record<string, ArgValue>>;
    }
  | { readonly kind: "any"; readonly of: readonly [NeedDecl, NeedDecl, ...NeedDecl[]] }
  | {
      readonly kind: "answer";
      readonly roles: readonly [RoleName, ...RoleName[]];
      readonly shape: SchemaName;
      readonly variants?: readonly [string, ...string[]];
    }
  | { readonly kind: "authorization"; readonly class: ClassName }
  | {
      readonly kind: "authorization";
      readonly classFromCaseField: string;
      readonly allowedClasses: readonly [ClassName, ...ClassName[]];
    }
  | {
      readonly kind: "children";
      readonly protocol?: ProtocolName;
      readonly condition: "ended";
      readonly allowEmpty: boolean;
    }
  | {
      readonly kind: "children";
      readonly protocol?: ProtocolName;
      readonly condition: "state";
      readonly state: StateName;
      readonly allowEmpty: boolean;
    }
  | {
      readonly kind: "message";
      readonly messageKind: MessageKindName;
      readonly fromRoles: readonly [RoleName, ...RoleName[]];
    }
  | { readonly kind: "bound-reached"; readonly step: StepName };

export type RecordMode = "set" | "append";
export type EffectDecl =
  | {
      readonly kind: "record-data";
      readonly mode: RecordMode;
      readonly targetField: string;
      readonly fromAnswerField: string;
    }
  | {
      readonly kind: "record-data";
      readonly mode: RecordMode;
      readonly targetField: string;
      readonly value: ArgValue;
    }
  | {
      readonly kind: "record-data";
      readonly mode: RecordMode;
      readonly targetField: string;
      readonly valueMap: Readonly<Record<string, ArgValue>>;
    }
  | {
      readonly kind: "open-child";
      readonly protocol: ProtocolName;
      readonly forRole: RoleName;
      readonly seatScopeFromField?: string;
      readonly dataMap: Readonly<Record<string, ArgValue>>;
    }
  | {
      readonly kind: "emit-message";
      readonly messageKind: MessageKindName;
      readonly toRole: RoleName;
      readonly payloadMap?: Readonly<Record<string, ArgValue>>;
    }
  | {
      readonly kind: "call-action";
      readonly action: ActionId;
      readonly args: Readonly<Record<string, ArgValue>>;
    };

export interface BoundByFieldDecl {
  readonly field: string;
  readonly values: Readonly<Record<string, PositiveInt>>;
}
export interface BoundDecl {
  readonly max: PositiveInt;
  readonly byField?: BoundByFieldDecl;
  readonly onLimit: RoleName;
}
export interface StepDecl {
  readonly name: StepName;
  readonly from: StateName;
  readonly to: StateName;
  readonly needs: readonly NeedDecl[];
  readonly then: readonly EffectDecl[];
  readonly bound?: BoundDecl;
  readonly optional?: boolean;
}
export interface EngineManagedFieldPolicy {
  readonly default?: JsonValue;
  readonly allowFromParentEffect?: boolean;
}
export interface ProtocolDecl {
  readonly states: readonly [StateName, StateName, ...StateName[]];
  readonly start: StateName;
  readonly final: readonly [StateName, ...StateName[]];
  readonly data: SchemaName;
  readonly openData?: SchemaName;
  readonly engineManagedFields?: Readonly<Record<string, EngineManagedFieldPolicy>>;
  readonly predecessorField?: string;
  readonly roleViews?: Readonly<Record<string, ViewPolicyDecl>>;
  readonly children: readonly ProtocolName[];
  readonly steps: readonly [StepDecl, ...StepDecl[]];
}
export type EffortLevel = "low" | "medium" | "high";
export interface FallbackSeatBindingDecl {
  readonly provider: string;
  readonly model: string;
  readonly effort: EffortLevel;
}
export interface SeatBindingDecl extends FallbackSeatBindingDecl {
  readonly fallback?: FallbackSeatBindingDecl;
}
export interface RosterDecl {
  readonly seating: Readonly<Record<string, SeatBindingDecl>>;
  readonly caps: Readonly<Record<string, RosterCap>>;
  readonly spendCapUsd?: PositiveNumber;
  readonly grants: Readonly<Record<string, JsonValue>>;
}
export interface TelarSpecV1 {
  readonly format: "telar.spec/1";
  readonly profile?: "m1";
  readonly name: SpecName;
  readonly governedBy: ClassName;
  readonly schemas: Readonly<Record<string, TypeSchema>>;
  readonly classes: Readonly<Record<string, ClassDecl>>;
  readonly roles: Readonly<Record<string, RoleDecl>>;
  readonly checks: Readonly<Record<string, CheckDecl>>;
  readonly actions: Readonly<Record<string, ActionDecl>>;
  readonly messages: Readonly<Record<string, MessageDecl>>;
  readonly root: ProtocolName;
  readonly protocols: Readonly<Record<string, ProtocolDecl>>;
  readonly roster: RosterDecl;
}
export const CompiledVersionSchema: Schema.Struct<{
  readonly specHash: typeof Sha256Hex;
  readonly casesHash: typeof Sha256Hex;
  readonly rosterHash: typeof Sha256Hex;
}> = Schema.Struct({
  specHash: Sha256Hex,
  casesHash: Sha256Hex,
  rosterHash: Sha256Hex,
});
export type CompiledVersion = typeof CompiledVersionSchema.Type;
