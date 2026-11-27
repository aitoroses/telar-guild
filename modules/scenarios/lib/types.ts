import * as Schema from "effect/Schema";
import type { TelarSpecV1 } from "../../protocols/index.ts";

export const SCENARIO_ID_PATTERN: RegExp = /^[a-z0-9][a-z0-9/_.-]*$/;
export const STORY_ID_PATTERN: RegExp = /^story-(?:[1-9]|[1-5][0-9]|6[0-4])$/;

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

export const scenarioId: (value: string) => ScenarioId = Schema.decodeUnknownSync(ScenarioId);
export const storyId: (value: string) => StoryId = Schema.decodeUnknownSync(StoryId);

export declare const EMPTY_BINDINGS: unique symbol;
export type EmptyBindings = { readonly [EMPTY_BINDINGS]?: never };

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;
type IsSingleLiteral<S extends string> = [S] extends [never]
  ? false
  : {} extends Record<S, true>
    ? false
    : [S] extends ["" | "$"]
      ? false
      : IsUnion<S> extends true
        ? false
        : true;
export type LiteralAlias<A extends string> = IsSingleLiteral<A> extends true ? A : never;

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
export type LiteralBindMap<Cases extends Record<string, string>, Bind extends StepBindMap<Cases>> =
  HasNonLiteralOrOptionalKey<Bind> extends true
    ? never
    : [RequiredLiteralKeys<Bind>] extends [never]
      ? never
      : Bind;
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
export type ClockInput = { readonly at: string } | { readonly advanceMs: number };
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
export interface CountExpect {
  readonly match: Readonly<Record<string, unknown>>;
  readonly equals: number;
}
export interface TrailExpect {
  readonly scope?: "step" | "all";
  readonly contains?: readonly Readonly<Record<string, unknown>>[];
  readonly sequence?: readonly Readonly<Record<string, unknown>>[];
  readonly counts?: readonly CountExpect[];
  readonly absent?: readonly Readonly<Record<string, unknown>>[];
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
  readonly trail?: TrailExpect;
  readonly world?: WorldExpect;
  readonly extensions?: Readonly<Record<string, unknown>>;
}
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
  readonly config?: string | Readonly<Record<string, unknown>>;
  readonly world?: WorldConfig;
  readonly steps: readonly [ScenarioStepV1, ...ScenarioStepV1[]];
}
export interface ScenarioBuilder<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
> {
  world(world: WorldConfig): ScenarioBuilder<Cases, Seats>;
  config(config: string | Readonly<Record<string, unknown>>): ScenarioBuilder<Cases, Seats>;
  open<const Alias extends string, P extends string>(
    alias: LiteralAlias<Alias>,
    input: OpenInput<Cases, P>,
    expect?: StepExpect<Cases & Record<Alias, P>, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases & Record<Alias, P>, Seats>;
  openUnbound(
    input: OpenInput<Cases, string>,
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  bindSeat<const Alias extends string, R extends string>(
    alias: LiteralAlias<Alias>,
    input: BindSeatInput<Cases, R>,
    expect?: StepExpect<Cases, Seats & Record<Alias, R>>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats & Record<Alias, R>>;
  closeSeat(
    seat: keyof Seats & string,
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  roleAvailability(
    input: { readonly role: string; readonly available: boolean; readonly reason?: string },
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  answer(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    options?: { readonly note?: string; readonly expect?: StepExpect<Cases, Seats> },
  ): ScenarioBuilder<Cases, Seats>;
  answer<const Bind extends StepBindMap<Cases>>(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    options: {
      readonly note?: string;
      readonly bind: LiteralBindMap<Cases, Bind>;
      readonly expect?: StepExpect<Cases & BoundCasesFrom<Bind>, Seats & BoundSeatsFrom<Bind>>;
    },
  ): ScenarioBuilder<Cases & BoundCasesFrom<Bind>, Seats & BoundSeatsFrom<Bind>>;
  message(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly toRole: string;
      readonly messageKind: string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  cancel(
    input: { readonly case: keyof Cases & string; readonly reason: string },
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  worldEvent(
    event: WorldEventInput,
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  clock(
    input: ClockInput,
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  extension(
    input: NamespacedInput,
    expect?: StepExpect<Cases, Seats>,
    note?: string,
  ): ScenarioBuilder<Cases, Seats>;
  build(): ScenarioV1;
}
