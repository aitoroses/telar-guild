import * as Schema from "effect/Schema";

const ID_RE = /^[a-z][a-z0-9-]*$/;
const NS_ID_RE = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;
const NS_OR_ID_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const VALIDATOR_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*\/[a-z][a-z0-9-]*\/[1-9][0-9]*$/;

type BStr<B extends string> = Schema.brand<Schema.String, B>;
type BFin<B extends string> = Schema.brand<typeof Schema.Finite, B>;
type Rec<V> = Readonly<Record<string, V>>;
type NonEmpty<T> = readonly [T, ...T[]];
const chk = Schema.check;
const pat = Schema.isPattern;
const br = Schema.brand;
const S = Schema.String;
const F = Schema.Finite;

export const IdentifierString: Schema.String = S.pipe(chk(pat(ID_RE)));
export const NamespacedOrIdString: Schema.String = S.pipe(chk(pat(NS_OR_ID_RE)));
export const SpecName: BStr<"SpecName"> = IdentifierString.pipe(br("SpecName"));
export type SpecName = typeof SpecName.Type;
export const SchemaName: BStr<"SchemaName"> = IdentifierString.pipe(br("SchemaName"));
export type SchemaName = typeof SchemaName.Type;
export const ProtocolName: BStr<"ProtocolName"> = IdentifierString.pipe(br("ProtocolName"));
export type ProtocolName = typeof ProtocolName.Type;
export const StateName: BStr<"StateName"> = IdentifierString.pipe(br("StateName"));
export type StateName = typeof StateName.Type;
export const StepName: BStr<"StepName"> = IdentifierString.pipe(br("StepName"));
export type StepName = typeof StepName.Type;
export const BoundName: BStr<"BoundName"> = IdentifierString.pipe(br("BoundName"));
export type BoundName = typeof BoundName.Type;
export const RoleName: BStr<"RoleName"> = IdentifierString.pipe(br("RoleName"));
export type RoleName = typeof RoleName.Type;
export const ClassName: BStr<"ClassName"> = IdentifierString.pipe(br("ClassName"));
export type ClassName = typeof ClassName.Type;
export const MessageKindName: BStr<"MessageKindName"> = IdentifierString.pipe(
  br("MessageKindName"),
);
export type MessageKindName = typeof MessageKindName.Type;
export const CheckId: BStr<"CheckId"> = NamespacedOrIdString.pipe(br("CheckId"));
export type CheckId = typeof CheckId.Type;
export const ActionId: BStr<"ActionId"> = NamespacedOrIdString.pipe(br("ActionId"));
export type ActionId = typeof ActionId.Type;
export const NamespacedId: BStr<"NamespacedId"> = S.pipe(chk(pat(NS_ID_RE)), br("NamespacedId"));
export type NamespacedId = typeof NamespacedId.Type;
export const Sha256Hex: BStr<"Sha256Hex"> = S.pipe(chk(pat(SHA256_RE)), br("Sha256Hex"));
export type Sha256Hex = typeof Sha256Hex.Type;
export const ValidatorId: BStr<"ValidatorId"> = S.pipe(chk(pat(VALIDATOR_RE)), br("ValidatorId"));
export type ValidatorId = typeof ValidatorId.Type;
export const PositiveInt: Schema.brand<typeof Schema.Int, "PositiveInt"> = Schema.Int.pipe(
  chk(Schema.isGreaterThanOrEqualTo(1)),
  chk(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  br("PositiveInt"),
);
export type PositiveInt = typeof PositiveInt.Type;
export const FiniteNumber: BFin<"FiniteNumber"> = F.pipe(br("FiniteNumber"));
export type FiniteNumber = typeof FiniteNumber.Type;
export const PositiveNumber: BFin<"PositiveNumber"> = F.pipe(
  chk(Schema.isGreaterThan(0)),
  br("PositiveNumber"),
);
export type PositiveNumber = typeof PositiveNumber.Type;
export const RosterCap: BFin<"RosterCap"> = F.pipe(
  chk(Schema.isGreaterThan(0)),
  chk(Schema.isLessThanOrEqualTo(1)),
  br("RosterCap"),
);
export type RosterCap = typeof RosterCap.Type;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}
export type Audience = "person" | "agent";
export type SchemaAnnotations = {
  readonly description?: string;
  readonly examples?: readonly JsonValue[];
  readonly audience?: Audience;
};
export type StructFieldDecl = { readonly schema: TypeSchema; readonly optional?: true };
export type TypeSchema = (
  | {
      readonly kind: "string";
      readonly brand?: string;
      readonly nonEmpty?: boolean;
      readonly maxLength?: PositiveInt;
      readonly validator?: ValidatorId;
    }
  | {
      readonly kind: "number";
      readonly brand?: string;
      readonly integer?: boolean;
      readonly min?: FiniteNumber;
      readonly max?: FiniteNumber;
      readonly exclusiveMin?: FiniteNumber;
      readonly exclusiveMax?: FiniteNumber;
    }
  | { readonly kind: "boolean"; readonly brand?: string }
  | { readonly kind: "literal"; readonly value: string | FiniteNumber | boolean }
  | { readonly kind: "enum"; readonly values: NonEmpty<string> }
  | { readonly kind: "array"; readonly item: TypeSchema; readonly nonEmpty?: boolean }
  | {
      readonly kind: "struct";
      readonly fields: Rec<StructFieldDecl>;
      readonly validator?: ValidatorId;
    }
  | { readonly kind: "union"; readonly tag: string; readonly variants: Rec<TypeSchema> }
  | { readonly kind: "ref"; readonly schema: SchemaName }
) &
  SchemaAnnotations;

export type DelegationDecl = { readonly role: RoleName; readonly forRole: RoleName };
export type ClassDecl = {
  readonly authorizedRoles: NonEmpty<RoleName>;
  readonly delegatedWhenAway?: readonly DelegationDecl[];
  readonly requires: readonly CheckId[];
  readonly admitsImpossible: boolean;
};
export type ViewKind = "lineage" | "blind" | "all";
export type ViewPolicyDecl = { readonly view: ViewKind; readonly includePredecessor?: boolean };
export type SeatLabelsDecl = Rec<NonEmpty<string>>;
export type RoleDecl = ViewPolicyDecl & { readonly seatLabels?: SeatLabelsDecl };
export type EvaluatorId = ValidatorId | CheckId;
export type CheckDecl = { readonly input: SchemaName; readonly evaluator?: EvaluatorId };
export type ActionDecl = {
  readonly input: SchemaName;
  readonly output: SchemaName;
  readonly class?: ClassName;
  readonly revert?: ActionId;
  readonly release?: ActionId;
  readonly reversible?: boolean;
};
export type MissArgDecl =
  | { readonly $message: "id" | "kind" | "toRole" | "case" }
  | { readonly $literal: JsonValue };
export type MissActionDecl =
  | { readonly kind: "redeliver" }
  | {
      readonly kind: "open";
      readonly protocol: ProtocolName;
      readonly forRole: RoleName;
      readonly dataMap: Rec<MissArgDecl>;
    };
export type SpecAckDecl =
  | { readonly kind: "none" }
  | {
      readonly kind: "read";
      readonly within: PositiveInt;
      readonly onMiss: NonEmpty<MissActionDecl>;
    }
  | {
      readonly kind: "answer";
      readonly shape: SchemaName;
      readonly within: PositiveInt;
      readonly onMiss: NonEmpty<MissActionDecl>;
    };
export type MessageDecl = {
  readonly payload: SchemaName;
  readonly template: string;
  readonly ack: SpecAckDecl;
};
export type ArgValue =
  | { readonly $field: string }
  | { readonly $answer: string }
  | { readonly $seat: "id" | "role" }
  | { readonly $cause: "fact" }
  | { readonly $literal: JsonValue };
export type SeatLabelNeed = { readonly key: string; readonly values: NonEmpty<string> };
export type ChildFilterDecl = { readonly childField: string; readonly parentField: string };
export type NeedDecl =
  | { readonly kind: "check"; readonly check: CheckId; readonly args: Rec<ArgValue> }
  | { readonly kind: "any"; readonly of: readonly [NeedDecl, NeedDecl, ...NeedDecl[]] }
  | {
      readonly kind: "answer";
      readonly roles: NonEmpty<RoleName>;
      readonly shape: SchemaName;
      readonly variants?: NonEmpty<string>;
      readonly seatLabel?: SeatLabelNeed;
    }
  | { readonly kind: "authorization"; readonly class: ClassName }
  | {
      readonly kind: "authorization";
      readonly classFromCaseField: string;
      readonly allowedClasses: NonEmpty<ClassName>;
    }
  | {
      readonly kind: "children";
      readonly protocol?: ProtocolName;
      readonly condition: "ended";
      readonly where?: ChildFilterDecl;
      readonly allowEmpty: boolean;
    }
  | {
      readonly kind: "children";
      readonly protocol?: ProtocolName;
      readonly condition: "state" | "ended-in";
      readonly state: StateName;
      readonly where?: ChildFilterDecl;
      readonly allowEmpty: boolean;
    }
  | {
      readonly kind: "message";
      readonly messageKind: MessageKindName;
      readonly fromRoles: NonEmpty<RoleName>;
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
      readonly valueMap: Rec<ArgValue>;
    }
  | {
      readonly kind: "open-child";
      readonly protocol: ProtocolName;
      readonly forRole: RoleName;
      readonly seatScopeFromField?: string;
      readonly dataMap: Rec<ArgValue>;
    }
  | {
      readonly kind: "emit-message";
      readonly messageKind: MessageKindName;
      readonly toRole: RoleName;
      readonly payloadMap?: Rec<ArgValue>;
    }
  | { readonly kind: "call-action"; readonly action: ActionId; readonly args: Rec<ArgValue> };

export type BoundByFieldDecl = { readonly field: string; readonly values: Rec<PositiveInt> };
export type BoundDecl = {
  readonly max: PositiveInt;
  readonly byField?: BoundByFieldDecl;
  readonly onLimit: RoleName;
};
export type BoundRef = { readonly ref: BoundName };
export type StepBoundDecl = BoundDecl | BoundRef;
export type StepDecl = {
  readonly name: StepName;
  readonly from: StateName;
  readonly to: StateName;
  readonly needs: readonly NeedDecl[];
  readonly then: readonly EffectDecl[];
  readonly bound?: StepBoundDecl;
  readonly optional?: boolean;
};
export type FieldByFieldDecl = { readonly field: string; readonly values: Rec<JsonValue> };
export type EngineManagedFieldPolicy =
  | { readonly default?: JsonValue; readonly allowFromParentEffect?: boolean }
  | {
      readonly byField: FieldByFieldDecl;
      readonly default: JsonValue;
      readonly allowFromParentEffect?: false;
    }
  | { readonly digestOf: string; readonly allowFromParentEffect?: boolean }
  | { readonly fromPredecessor: string; readonly allowFromParentEffect?: false };
export type ProtocolDecl = {
  readonly states: readonly [StateName, StateName, ...StateName[]];
  readonly start: StateName;
  readonly final: NonEmpty<StateName>;
  readonly data: SchemaName;
  readonly openData?: SchemaName;
  readonly engineManagedFields?: Rec<EngineManagedFieldPolicy>;
  readonly predecessorField?: string;
  readonly predecessorProtocol?: ProtocolName;
  readonly roleViews?: Rec<ViewPolicyDecl>;
  readonly children: readonly ProtocolName[];
  readonly bounds?: Rec<BoundDecl>;
  readonly acks?: Rec<SpecAckDecl>;
  readonly steps: NonEmpty<StepDecl>;
};
export type EffortLevel = "low" | "medium" | "high";
export type FallbackSeatBindingDecl = {
  readonly provider: string;
  readonly model: string;
  readonly effort: EffortLevel;
};
export type SeatBindingDecl = FallbackSeatBindingDecl & {
  readonly fallback?: FallbackSeatBindingDecl;
};
export type RosterDecl = {
  readonly seating: Rec<SeatBindingDecl>;
  readonly caps: Rec<RosterCap>;
  readonly spendCapUsd?: PositiveNumber;
  readonly grants: Rec<JsonValue>;
};
export type HooksDecl = {
  readonly send?: NamespacedId;
};
export interface TelarSpecV1 {
  readonly format: "telar.spec/1";
  readonly profile?: "m1";
  readonly name: SpecName;
  readonly governedBy: ClassName;
  readonly schemas: Rec<TypeSchema>;
  readonly classes: Rec<ClassDecl>;
  readonly roles: Rec<RoleDecl>;
  readonly checks: Rec<CheckDecl>;
  readonly actions: Rec<ActionDecl>;
  readonly messages: Rec<MessageDecl>;
  readonly root: ProtocolName;
  readonly protocols: Rec<ProtocolDecl>;
  readonly roster: RosterDecl;
  readonly hooks?: HooksDecl;
}
export const CompiledVersionSchema: Schema.Struct<{
  readonly specHash: typeof Sha256Hex;
  readonly casesHash: typeof Sha256Hex;
  readonly rosterHash: typeof Sha256Hex;
}> = Schema.Struct({ specHash: Sha256Hex, casesHash: Sha256Hex, rosterHash: Sha256Hex });
export type CompiledVersion = typeof CompiledVersionSchema.Type;
