import * as Schema from "effect/Schema";
import type { TelarSpecV1 } from "../../protocols/index.ts";

const SCENARIO_ID_PATTERN: RegExp = /^[a-z0-9][a-z0-9/_.-]*$/;
const STORY_ID_PATTERN: RegExp = /^story-(?:[1-9]|[1-5][0-9]|6[0-4])$/;

export const ScenarioId: Schema.brand<Schema.String, "ScenarioId"> = Schema.String.pipe(
  Schema.check(Schema.isPattern(SCENARIO_ID_PATTERN)),
  Schema.brand("ScenarioId"),
);
export type ScenarioId = typeof ScenarioId.Type;

export const StoryId: Schema.brand<Schema.String, "StoryId"> = Schema.String.pipe(
  Schema.check(Schema.isPattern(STORY_ID_PATTERN)),
  Schema.brand("StoryId"),
);
export type StoryId = typeof StoryId.Type;

export const NonNegativeInt: Schema.brand<typeof Schema.Int, "NonNegativeInt"> = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  Schema.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  Schema.brand("NonNegativeInt"),
);
export type NonNegativeInt = typeof NonNegativeInt.Type;

export const scenarioId: (value: string) => ScenarioId = Schema.decodeUnknownSync(ScenarioId);
export const storyId: (value: string) => StoryId = Schema.decodeUnknownSync(StoryId);
export const nonNegativeInt: (value: number) => NonNegativeInt =
  Schema.decodeUnknownSync(NonNegativeInt);

export declare const EMPTY_BINDINGS: unique symbol;
export type EmptyBindings = { readonly [EMPTY_BINDINGS]?: never };

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;
type IsSingleLiteral<S extends string> = [S] extends [never]
  ? false
  : {} extends Record<S, true>
    ? false
    : IsUnion<S> extends true
      ? false
      : true;
type IsValidAlias<S extends string> = S extends `$${infer Rest}`
  ? Rest extends "" | `$${string}`
    ? false
    : true
  : false;
type AllValidAliases<Keys extends string> = [Keys] extends [never]
  ? false
  : false extends (Keys extends unknown ? IsValidAlias<Keys> : never)
    ? false
    : true;
export type LiteralAlias<A extends string, Existing extends string = never> =
  IsSingleLiteral<A> extends true
    ? IsValidAlias<A> extends true
      ? A extends Existing
        ? never
        : A
      : never
    : never;

type RequiredLiteralKeys<T> = {
  [K in keyof T]-?: K extends string
    ? {} extends Pick<T, K>
      ? never
      : {} extends Record<K, true>
        ? never
        : K
    : never;
}[keyof T];
type HasNonLiteralOrOptionalKey<T> = [Exclude<keyof T, RequiredLiteralKeys<T>>] extends [never]
  ? false
  : true;

export interface CaseBindingDescriptor<Cases extends Record<string, string>> {
  readonly kind: "case";
  readonly protocol: string;
  readonly parent?: keyof Cases & string;
  readonly forRole?: string;
  readonly scope?: string;
  readonly index?: number;
}
export interface SeatBindingDescriptor<Cases extends Record<string, string>> {
  readonly kind: "seat";
  readonly role: string;
  readonly case?: keyof Cases & string;
  readonly scope?: string;
  readonly index?: number;
}
export type StepBindingDescriptor<Cases extends Record<string, string>> =
  | CaseBindingDescriptor<Cases>
  | SeatBindingDescriptor<Cases>;
export type StepBindMap<Cases extends Record<string, string>> = Readonly<
  Record<string, StepBindingDescriptor<Cases>>
>;
export type LiteralBindMap<
  Cases extends Record<string, string>,
  Bind extends StepBindMap<Cases>,
  Seats extends Record<string, string> = EmptyBindings,
> =
  HasNonLiteralOrOptionalKey<Bind> extends true
    ? never
    : AllValidAliases<RequiredLiteralKeys<Bind>> extends false
      ? never
      : [
            Extract<RequiredLiteralKeys<Bind>, (keyof Cases & string) | (keyof Seats & string)>,
          ] extends [never]
        ? Bind
        : never;
export type BoundCasesFrom<Bind extends Readonly<Record<string, { readonly kind: string }>>> = {
  readonly [
    K in RequiredLiteralKeys<Bind> as Bind[K] extends { readonly kind: "case" } ? K : never
  ]: Bind[K] extends { readonly kind: "case"; readonly protocol: infer P extends string }
    ? P
    : never;
};
export type BoundSeatsFrom<Bind extends Readonly<Record<string, { readonly kind: string }>>> = {
  readonly [
    K in RequiredLiteralKeys<Bind> as Bind[K] extends { readonly kind: "seat" } ? K : never
  ]: Bind[K] extends { readonly kind: "seat"; readonly role: infer R extends string } ? R : never;
};

export type ScenarioConfigInput = string | Readonly<Record<string, unknown>>;
export type ScenarioConfigOrigin =
  | {
      readonly kind: "plugin-config";
      readonly config: ScenarioConfigInput;
      readonly spec: string | TelarSpecV1;
    }
  | {
      readonly kind: "compiled-from-config";
      readonly configId: string;
      readonly spec: string | TelarSpecV1;
    };
export type BindSeatInput<Cases extends Record<string, string>, R extends string> =
  | { readonly binding: "case"; readonly role: R; readonly case: keyof Cases & string }
  | { readonly binding: "scope"; readonly role: R; readonly scope: string }
  | { readonly binding: "all"; readonly role: R };
export type WorldEventInput =
  | {
      readonly kind: "check";
      readonly check: string;
      readonly args: Readonly<Record<string, unknown>>;
      readonly ok: boolean;
      readonly hint?: string;
    }
  | {
      readonly kind: "source";
      readonly source: string;
      readonly name: string;
      readonly payload: Readonly<Record<string, unknown>>;
    };
export type ClockInput =
  | { readonly at: string; readonly advanceMs?: never }
  | { readonly advanceMs: NonNegativeInt; readonly at?: never };
export interface NamespacedInput {
  readonly kind: `${string}.${string}`;
  readonly [key: string]: unknown;
}
export interface CheckStub {
  readonly default?: boolean;
  readonly byArgs?: readonly {
    readonly match: Readonly<Record<string, unknown>>;
    readonly ok: boolean;
    readonly hint?: string;
  }[];
}
export interface ActionStub {
  readonly returns?: Readonly<Record<string, unknown>>;
  readonly returnsSequence?: readonly Readonly<Record<string, unknown>>[];
  readonly byArgs?: readonly {
    readonly match: Readonly<Record<string, unknown>>;
    readonly returns: Readonly<Record<string, unknown>>;
  }[];
}
export interface ScriptedSeatReply {
  readonly onCase?: string;
  readonly onShape?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}
export interface WorldConfig {
  readonly clockStart?: string;
  readonly checks?: Readonly<Record<string, CheckStub>>;
  readonly actions?: Readonly<Record<string, ActionStub>>;
  readonly seats?: Readonly<Record<string, readonly ScriptedSeatReply[]>>;
  readonly extensions?: Readonly<Record<string, unknown>>;
}
export type CasePhase = "open" | "final-pending-effects" | "closed" | "cancelled";
export interface ResultExpect {
  readonly ok?: boolean;
  readonly code?: string;
  readonly reasonContains?: string;
}
export interface DebtExpect {
  readonly shape: string;
  readonly scope?: string;
  readonly variants?: readonly string[];
  readonly reason?: string;
}
export interface SeatDebtExpect<CaseRef extends string> {
  readonly case: CaseRef;
  readonly shape: string;
  readonly reason?: string;
}
export interface ViewExpect<CaseRef extends string> {
  readonly visibleCases?: readonly CaseRef[];
  readonly hiddenCases?: readonly CaseRef[];
  readonly caseData?: Readonly<Partial<Record<CaseRef, Readonly<Record<string, unknown>>>>>;
}
export interface TrailMatcher<CaseRef extends string = string, SeatRef extends string = string> {
  readonly kind?: string;
  readonly case?: CaseRef;
  readonly seat?: SeatRef;
  readonly parent?: CaseRef;
  readonly child?: CaseRef;
  readonly [key: string]: unknown;
}
export interface CountExpect<CaseRef extends string = string, SeatRef extends string = string> {
  readonly match: TrailMatcher<CaseRef, SeatRef>;
  readonly equals: NonNegativeInt;
}
export interface TrailExpect<CaseRef extends string = string, SeatRef extends string = string> {
  readonly scope?: "step" | "all";
  readonly contains?: readonly TrailMatcher<CaseRef, SeatRef>[];
  readonly sequence?: readonly TrailMatcher<CaseRef, SeatRef>[];
  readonly counts?: readonly CountExpect<CaseRef, SeatRef>[];
  readonly absent?: readonly TrailMatcher<CaseRef, SeatRef>[];
}
export interface WorldExpect {
  readonly awaitedChecks?: readonly {
    readonly check: string;
    readonly args: Readonly<Record<string, unknown>>;
  }[];
  readonly calls?: {
    readonly scope?: "step" | "all";
    readonly contains?: readonly Readonly<Record<string, unknown>>[];
    readonly counts?: readonly CountExpect[];
    readonly absent?: readonly Readonly<Record<string, unknown>>[];
  };
}
export interface StepExpect<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
> {
  readonly result?: ResultExpect;
  readonly states?: Readonly<Partial<Record<keyof Cases & string, string>>>;
  readonly phases?: Readonly<Partial<Record<keyof Cases & string, CasePhase>>>;
  readonly data?: Readonly<
    Partial<Record<keyof Cases & string, Readonly<Record<string, unknown>>>>
  >;
  readonly debts?: Readonly<
    Partial<Record<keyof Cases & string, Readonly<Record<string, DebtExpect>>>>
  >;
  readonly seatDebts?: Readonly<
    Partial<Record<keyof Seats & string, readonly SeatDebtExpect<keyof Cases & string>[]>>
  >;
  readonly views?: Readonly<
    Partial<Record<keyof Seats & string, ViewExpect<keyof Cases & string>>>
  >;
  readonly trail?: TrailExpect<keyof Cases & string, keyof Seats & string>;
  readonly world?: WorldExpect;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

type ExactKeyMap<Map, Allowed extends string> = [Exclude<keyof Map & string, Allowed>] extends [
  never,
]
  ? Map
  : { readonly [K in keyof Map]: K extends Allowed ? Map[K] : never };

type CheckEmbeddedAlias<V, Allowed extends string> = V extends `$${string}`
  ? V extends Allowed
    ? V
    : Allowed
  : V extends readonly (infer Elem)[]
    ? readonly CheckEmbeddedAlias<Elem, Allowed>[]
    : V extends Readonly<Record<string, unknown>>
      ? { readonly [K in keyof V]: CheckEmbeddedAlias<V[K], Allowed> }
      : V;

type ExactViews<Views, CaseKeys extends string, SeatKeys extends string> = {
  readonly [K in keyof Views]: K extends SeatKeys
    ? Views[K] extends { readonly caseData?: infer CD }
      ? Omit<Views[K], "caseData"> & { readonly caseData?: ExactKeyMap<CD, CaseKeys> }
      : Views[K]
    : never;
};

export type ExactStepExpect<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
  Expect extends StepExpect<Cases, Seats>,
> = Expect & {
  readonly [K in keyof Expect]: K extends "states" | "phases" | "debts"
    ? ExactKeyMap<Expect[K], keyof Cases & string>
    : K extends "data"
      ? ExactKeyMap<
          CheckEmbeddedAlias<Expect[K], (keyof Cases & string) | (keyof Seats & string)>,
          keyof Cases & string
        >
      : K extends "seatDebts"
        ? ExactKeyMap<Expect[K], keyof Seats & string>
        : K extends "views"
          ? ExactViews<Expect[K], keyof Cases & string, keyof Seats & string>
          : K extends "trail" | "world"
            ? CheckEmbeddedAlias<Expect[K], (keyof Cases & string) | (keyof Seats & string)>
            : Expect[K];
};

export interface OpenInput<Cases extends Record<string, string>, P extends string> {
  readonly protocol: P;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly parent?: keyof Cases & string;
  readonly forRole?: string;
  readonly scope?: string;
}
export interface ScenarioStepV1 {
  readonly note?: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly bind?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly expect?: Readonly<Record<string, unknown>>;
}
export interface ScenarioV1 {
  readonly format: "telar.scenario/1";
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories?: readonly StoryId[];
  readonly spec: string | TelarSpecV1;
  readonly config?: ScenarioConfigInput;
  readonly world?: WorldConfig;
  readonly steps: readonly [ScenarioStepV1, ...ScenarioStepV1[]];
}

type AllAliases<C extends Record<string, string>, S extends Record<string, string>> =
  | (keyof C & string)
  | (keyof S & string);
export interface AnswerInput<C extends Record<string, string>, S extends Record<string, string>> {
  readonly case: keyof C & string;
  readonly seat: keyof S & string;
  readonly payload: Readonly<Record<string, unknown>>;
}
type StepFn<C extends Record<string, string>, S extends Record<string, string>, In> = <
  const E extends StepExpect<C, S> = StepExpect<C, S>,
>(
  input: In,
  expect?: ExactStepExpect<C, S, E>,
  note?: string,
) => ScenarioBuilder<C, S>;

export interface ScenarioBuilder<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
> {
  world(world: WorldConfig): ScenarioBuilder<Cases, Seats>;
  config(config: ScenarioConfigInput): ScenarioBuilder<Cases, Seats>;
  open<
    const Alias extends string,
    P extends string,
    const E extends StepExpect<Cases & Record<Alias, P>, Seats> = StepExpect<
      Cases & Record<Alias, P>,
      Seats
    >,
  >(
    alias: LiteralAlias<Alias, AllAliases<Cases, Seats>>,
    input: OpenInput<Cases, P>,
    expect?: ExactStepExpect<Cases & Record<Alias, P>, Seats, E>,
    note?: string,
  ): ScenarioBuilder<Cases & Record<Alias, P>, Seats>;
  readonly openUnbound: StepFn<Cases, Seats, OpenInput<Cases, string>>;
  bindSeat<
    const Alias extends string,
    R extends string,
    const E extends StepExpect<Cases, Seats & Record<Alias, R>> = StepExpect<
      Cases,
      Seats & Record<Alias, R>
    >,
  >(
    alias: LiteralAlias<Alias, AllAliases<Cases, Seats>>,
    input: BindSeatInput<Cases, R>,
    expect?: ExactStepExpect<Cases, Seats & Record<Alias, R>, E>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats & Record<Alias, R>>;
  readonly closeSeat: StepFn<Cases, Seats, keyof Seats & string>;
  readonly roleAvailability: StepFn<
    Cases,
    Seats,
    { readonly role: string; readonly available: boolean; readonly reason?: string }
  >;
  answer(input: AnswerInput<Cases, Seats>): ScenarioBuilder<Cases, Seats>;
  answer<const E extends StepExpect<Cases, Seats> = StepExpect<Cases, Seats>>(
    input: AnswerInput<Cases, Seats>,
    options: {
      readonly note?: string;
      readonly bind?: never;
      readonly expect?: ExactStepExpect<Cases, Seats, E>;
    },
  ): ScenarioBuilder<Cases, Seats>;
  answer<
    const Bind extends StepBindMap<Cases>,
    const E extends StepExpect<Cases & BoundCasesFrom<Bind>, Seats & BoundSeatsFrom<Bind>> =
      StepExpect<Cases & BoundCasesFrom<Bind>, Seats & BoundSeatsFrom<Bind>>,
  >(
    input: AnswerInput<Cases, Seats>,
    options: {
      readonly note?: string;
      readonly bind: LiteralBindMap<Cases, Bind, Seats>;
      readonly expect?: ExactStepExpect<
        Cases & BoundCasesFrom<Bind>,
        Seats & BoundSeatsFrom<Bind>,
        E
      >;
    },
  ): ScenarioBuilder<Cases & BoundCasesFrom<Bind>, Seats & BoundSeatsFrom<Bind>>;
  readonly message: StepFn<
    Cases,
    Seats,
    AnswerInput<Cases, Seats> & { readonly toRole: string; readonly messageKind: string }
  >;
  readonly cancel: StepFn<
    Cases,
    Seats,
    { readonly case: keyof Cases & string; readonly reason: string }
  >;
  readonly worldEvent: StepFn<Cases, Seats, WorldEventInput>;
  readonly clock: StepFn<Cases, Seats, ClockInput>;
  readonly extension: StepFn<Cases, Seats, NamespacedInput>;
  build(): ScenarioV1;
}
