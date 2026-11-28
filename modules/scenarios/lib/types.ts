import * as Schema from "effect/Schema";
import type { AdmittedGuildConfig, GuildConfigInput } from "../../config/index.ts";
import type { JudgmentProtocol, TelarSpecV1 } from "../../protocols/index.ts";

const SCENARIO_ID_RE = /^[a-z0-9][a-z0-9/_.-]*$/;
const STEP_ID_RE = /^[a-z0-9][a-z0-9/_.-]*$/;
const STORY_ID_RE = /^story-(?:[1-9]|[1-5][0-9]|6[0-4])$/;
type Rec<V = unknown> = Readonly<Record<string, V>>;
type StrRec = Record<string, string>;
type PRec<K extends string, V> = Readonly<Partial<Record<K, V>>>;

const S = Schema.String;
const chk = Schema.check;
const pat = Schema.isPattern;
const br = Schema.brand;
type BStr<B extends string> = Schema.brand<Schema.String, B>;

export const ScenarioId: BStr<"ScenarioId"> = S.pipe(chk(pat(SCENARIO_ID_RE)), br("ScenarioId"));
export type ScenarioId = typeof ScenarioId.Type;
export const StepId: BStr<"StepId"> = S.pipe(chk(pat(STEP_ID_RE)), br("StepId"));
export type StepId = typeof StepId.Type;
export const StoryId: BStr<"StoryId"> = S.pipe(chk(pat(STORY_ID_RE)), br("StoryId"));
export type StoryId = typeof StoryId.Type;
export const NonNegativeInt: Schema.brand<typeof Schema.Int, "NonNegativeInt"> = Schema.Int.pipe(
  chk(Schema.isGreaterThanOrEqualTo(0)),
  chk(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  br("NonNegativeInt"),
);
export type NonNegativeInt = typeof NonNegativeInt.Type;

const dec = Schema.decodeUnknownSync;
export const scenarioId: (v: string) => ScenarioId = dec(ScenarioId);
export const stepId: (v: string) => StepId = dec(StepId);
export const storyId: (v: string) => StoryId = dec(StoryId);
export const nonNegativeInt: (v: number) => NonNegativeInt = dec(NonNegativeInt);

declare const EMPTY_BINDINGS: unique symbol;
export type EmptyBindings = { readonly [EMPTY_BINDINGS]?: never };

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;
type IsSingleLiteral<S extends string> = [S] extends [never]
  ? false
  : {} extends Record<S, true>
    ? false
    : IsUnion<S> extends true
      ? false
      : true;
type IsValidAlias<S extends string> = S extends `$${infer R}`
  ? R extends "" | `$${string}`
    ? false
    : true
  : false;
type AllValidAliases<K extends string> = [K] extends [never]
  ? false
  : false extends (K extends unknown ? IsValidAlias<K> : never)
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

export type CaseBindingDescriptor<C extends StrRec> = {
  readonly kind: "case";
  readonly protocol: string;
  readonly parent?: keyof C & string;
  readonly forRole?: string;
  readonly scope?: string;
  readonly index?: number;
};
export type SeatBindingDescriptor<C extends StrRec> = {
  readonly kind: "seat";
  readonly role: string;
  readonly case?: keyof C & string;
  readonly scope?: string;
  readonly index?: number;
};
export type StepBindingDescriptor<C extends StrRec> =
  | CaseBindingDescriptor<C>
  | SeatBindingDescriptor<C>;
export type StepBindMap<C extends StrRec> = Rec<StepBindingDescriptor<C>>;
export type LiteralBindMap<
  Cases extends StrRec,
  Bind extends StepBindMap<Cases>,
  Seats extends StrRec = EmptyBindings,
> =
  HasNonLiteralOrOptionalKey<Bind> extends true
    ? never
    : AllValidAliases<RequiredLiteralKeys<Bind>> extends false
      ? never
      : [Extract<RequiredLiteralKeys<Bind>, AllAliases<Cases, Seats>>] extends [never]
        ? Bind
        : never;
export type BoundCasesFrom<Bind extends Rec<{ readonly kind: string }>> = {
  readonly [
    K in RequiredLiteralKeys<Bind> as Bind[K] extends { readonly kind: "case" } ? K : never
  ]: Bind[K] extends { readonly kind: "case"; readonly protocol: infer P extends string }
    ? P
    : never;
};
export type BoundSeatsFrom<Bind extends Rec<{ readonly kind: string }>> = {
  readonly [
    K in RequiredLiteralKeys<Bind> as Bind[K] extends { readonly kind: "seat" } ? K : never
  ]: Bind[K] extends { readonly kind: "seat"; readonly role: infer R extends string } ? R : never;
};

export type ScenarioConfigInput = string | GuildConfigInput | Rec;
export type ScenarioConfigOrigin =
  | {
      readonly kind: "plugin-config";
      readonly config: AdmittedGuildConfig;
      readonly spec: string | TelarSpecV1;
    }
  | {
      readonly kind: "compiled-from-config";
      readonly config: AdmittedGuildConfig;
      readonly judgments?: readonly JudgmentProtocol[];
      readonly spec?: never;
    };
type SeatLabels = { readonly labels?: Readonly<Record<string, string>> };
export type BindSeatInput<Cases extends StrRec, R extends string> = SeatLabels &
  (
    | { readonly binding: "case"; readonly role: R; readonly case: keyof Cases & string }
    | { readonly binding: "scope"; readonly role: R; readonly scope: string }
    | { readonly binding: "all"; readonly role: R }
  );
export type WorldEventInput =
  | {
      readonly kind: "check";
      readonly check: string;
      readonly args: Rec;
      readonly ok: boolean;
      readonly hint?: string;
    }
  | {
      readonly kind: "source";
      readonly source: string;
      readonly name: string;
      readonly payload: Rec;
    };
export type ClockInput =
  | { readonly at: string; readonly advanceMs?: never }
  | { readonly advanceMs: NonNegativeInt; readonly at?: never };
export interface NamespacedInput {
  readonly kind: `${string}.${string}`;
  readonly [key: string]: unknown;
}
export type CheckStub = {
  readonly default?: boolean;
  readonly byArgs?: readonly {
    readonly match: Rec;
    readonly ok: boolean;
    readonly hint?: string;
  }[];
};
export type ActionStub = {
  readonly returns?: Rec;
  readonly returnsSequence?: readonly Rec[];
  readonly byArgs?: readonly { readonly match: Rec; readonly returns: Rec }[];
};
export type ScriptedSeatReply = {
  readonly onCase?: string;
  readonly onShape?: string;
  readonly payload: Rec;
};
export type WorldConfig = {
  readonly clockStart?: string;
  readonly checks?: Rec<CheckStub>;
  readonly actions?: Rec<ActionStub>;
  readonly seats?: Rec<readonly ScriptedSeatReply[]>;
  readonly extensions?: Rec;
};
export type CasePhase = "open" | "final-pending-effects" | "closed" | "cancelled";
export type FieldProblemExpect = {
  readonly path: string;
  readonly code: string;
  readonly fix?: string;
};
export type ResultExpect = {
  readonly ok?: boolean;
  readonly code?: string;
  readonly reasonContains?: string;
  readonly fields?: readonly FieldProblemExpect[];
};
export type FieldInstructionExpect = {
  readonly path: string;
  readonly description?: string;
  readonly kind?: string;
  readonly required?: boolean;
  readonly audience?: "person" | "agent";
};
export type DebtExpect = {
  readonly shape: string;
  readonly scope?: string;
  readonly variants?: readonly string[];
  readonly reason?: string;
  readonly instructions?: { readonly fields?: readonly FieldInstructionExpect[] };
};
export type SeatDebtExpect<C extends string> = {
  readonly case: C;
  readonly shape: string;
  readonly reason?: string;
};
export type ViewExpect<C extends string> = {
  readonly visibleCases?: readonly C[];
  readonly hiddenCases?: readonly C[];
  readonly caseData?: PRec<C, Rec>;
};
export interface TrailMatcher<C extends string = string, S extends string = string> {
  readonly kind?: string;
  readonly case?: C;
  readonly seat?: S;
  readonly parent?: C;
  readonly child?: C;
  readonly [key: string]: unknown;
}
export type CountExpect<C extends string = string, S extends string = string> = {
  readonly match: TrailMatcher<C, S>;
  readonly equals: NonNegativeInt;
};
export type TrailExpect<C extends string = string, S extends string = string> = {
  readonly scope?: "step" | "all";
  readonly contains?: readonly TrailMatcher<C, S>[];
  readonly sequence?: readonly TrailMatcher<C, S>[];
  readonly counts?: readonly CountExpect<C, S>[];
  readonly absent?: readonly TrailMatcher<C, S>[];
};
export type WorldExpect = {
  readonly awaitedChecks?: readonly { readonly check: string; readonly args: Rec }[];
  readonly calls?: Omit<TrailExpect, "sequence">;
};
export type StepExpect<C extends StrRec, S extends StrRec> = {
  readonly result?: ResultExpect;
  readonly states?: PRec<keyof C & string, string>;
  readonly phases?: PRec<keyof C & string, CasePhase>;
  readonly data?: PRec<keyof C & string, Rec>;
  readonly debts?: PRec<keyof C & string, Rec<DebtExpect>>;
  readonly seatDebts?: PRec<keyof S & string, readonly SeatDebtExpect<keyof C & string>[]>;
  readonly views?: PRec<keyof S & string, ViewExpect<keyof C & string>>;
  readonly trail?: TrailExpect<keyof C & string, keyof S & string>;
  readonly world?: WorldExpect;
  readonly extensions?: Rec;
};

type ExactKeyMap<M, Allowed extends string> = [Exclude<keyof M & string, Allowed>] extends [never]
  ? M
  : { readonly [K in keyof M]: K extends Allowed ? M[K] : never };
type CheckEmbeddedAlias<V, Allowed extends string> = V extends `$${string}`
  ? V extends Allowed
    ? V
    : Allowed
  : V extends readonly (infer E)[]
    ? readonly CheckEmbeddedAlias<E, Allowed>[]
    : V extends Rec
      ? { readonly [K in keyof V]: CheckEmbeddedAlias<V[K], Allowed> }
      : V;
type ExactViews<Views, CK extends string, SK extends string> = {
  readonly [K in keyof Views]: K extends SK
    ? Views[K] extends { readonly caseData?: infer CD }
      ? Omit<Views[K], "caseData"> & { readonly caseData?: ExactKeyMap<CD, CK> }
      : Views[K]
    : never;
};
type AllAliases<C extends StrRec, S extends StrRec> = (keyof C & string) | (keyof S & string);

export type ExactStepExpect<C extends StrRec, S extends StrRec, E extends StepExpect<C, S>> = E & {
  readonly [K in keyof E]: K extends "states" | "phases" | "debts"
    ? ExactKeyMap<E[K], keyof C & string>
    : K extends "data"
      ? ExactKeyMap<CheckEmbeddedAlias<E[K], AllAliases<C, S>>, keyof C & string>
      : K extends "seatDebts"
        ? ExactKeyMap<E[K], keyof S & string>
        : K extends "views"
          ? ExactViews<E[K], keyof C & string, keyof S & string>
          : K extends "trail" | "world"
            ? CheckEmbeddedAlias<E[K], AllAliases<C, S>>
            : E[K];
};

export type OpenInput<C extends StrRec, P extends string> = {
  readonly protocol: P;
  readonly data?: Rec;
  readonly parent?: keyof C & string;
  readonly forRole?: string;
  readonly scope?: string;
};
export type ScenarioStepV1 = {
  readonly note?: string;
  readonly input: Rec;
  readonly bind?: Rec<Rec>;
  readonly expect?: Rec;
};
export type ScenarioV1 = {
  readonly format: "telar.scenario/1";
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories?: readonly StoryId[];
  readonly spec: string | TelarSpecV1;
  readonly config?: ScenarioConfigInput;
  readonly world?: WorldConfig;
  readonly steps: readonly [ScenarioStepV1, ...ScenarioStepV1[]];
};
export type AnswerInput<C extends StrRec, S extends StrRec> = {
  readonly case: keyof C & string;
  readonly seat: keyof S & string;
  readonly payload: Rec;
};
export type StepMeta = string | { readonly id?: string; readonly note?: string };
export type ScopeAliasMap<
  Outer extends StrRec,
  Local extends Readonly<Record<string, keyof Outer & string>>,
> = {
  readonly [K in keyof Local & string]: Local[K] extends keyof Outer & string
    ? Outer[Local[K]]
    : never;
};
type BuilderOf<
  C extends StrRec,
  S extends StrRec,
  AllowConfig extends boolean,
> = AllowConfig extends true ? ScenarioBuilder<C, S> : StoryScenarioBuilder<C, S>;
type StepFn<C extends StrRec, S extends StrRec, In, AllowConfig extends boolean = true> = <
  const E extends StepExpect<C, S> = StepExpect<C, S>,
>(
  input: In,
  expect?: ExactStepExpect<C, S, E>,
  meta?: StepMeta,
) => BuilderOf<C, S, AllowConfig>;
type AC<C extends StrRec, A extends string, P extends string> = C & Record<A, P>;
type AS<S extends StrRec, A extends string, R extends string> = S & Record<A, R>;
type BC<C extends StrRec, B extends StepBindMap<C>> = C & BoundCasesFrom<B>;
type BS<S extends StrRec, B extends Rec<{ readonly kind: string }>> = S & BoundSeatsFrom<B>;

export interface ScenarioBuilderBase<
  C extends StrRec,
  S extends StrRec,
  AllowConfig extends boolean,
> {
  world(world: WorldConfig): BuilderOf<C, S, AllowConfig>;
  open<
    const A extends string,
    P extends string,
    const E extends StepExpect<AC<C, A, P>, S> = StepExpect<AC<C, A, P>, S>,
  >(
    alias: LiteralAlias<A, AllAliases<C, S>>,
    input: OpenInput<C, P>,
    expect?: ExactStepExpect<AC<C, A, P>, S, E>,
    meta?: StepMeta,
  ): BuilderOf<AC<C, A, P>, S, AllowConfig>;
  readonly openUnbound: StepFn<C, S, OpenInput<C, string>, AllowConfig>;
  bindSeat<
    const A extends string,
    R extends string,
    const E extends StepExpect<C, AS<S, A, R>> = StepExpect<C, AS<S, A, R>>,
  >(
    alias: LiteralAlias<A, AllAliases<C, S>>,
    input: BindSeatInput<C, R>,
    expect?: ExactStepExpect<C, AS<S, A, R>, E>,
    meta?: StepMeta,
  ): BuilderOf<C, AS<S, A, R>, AllowConfig>;
  readonly closeSeat: StepFn<C, S, keyof S & string, AllowConfig>;
  readonly roleAvailability: StepFn<
    C,
    S,
    { readonly role: string; readonly available: boolean; readonly reason?: string },
    AllowConfig
  >;
  answer(input: AnswerInput<C, S>): BuilderOf<C, S, AllowConfig>;
  answer<const E extends StepExpect<C, S> = StepExpect<C, S>>(
    input: AnswerInput<C, S>,
    options: {
      readonly id?: string;
      readonly note?: string;
      readonly bind?: never;
      readonly expect?: ExactStepExpect<C, S, E>;
    },
  ): BuilderOf<C, S, AllowConfig>;
  answer<
    const B extends StepBindMap<C>,
    const E extends StepExpect<BC<C, B>, BS<S, B>> = StepExpect<BC<C, B>, BS<S, B>>,
  >(
    input: AnswerInput<C, S>,
    options: {
      readonly id?: string;
      readonly note?: string;
      readonly bind: LiteralBindMap<C, B, S>;
      readonly expect?: ExactStepExpect<BC<C, B>, BS<S, B>, E>;
    },
  ): BuilderOf<BC<C, B>, BS<S, B>, AllowConfig>;
  readonly message: StepFn<
    C,
    S,
    AnswerInput<C, S> & { readonly toRole: string; readonly messageKind: string },
    AllowConfig
  >;
  readonly cancel: StepFn<
    C,
    S,
    { readonly case: keyof C & string; readonly reason: string },
    AllowConfig
  >;
  readonly worldEvent: StepFn<C, S, WorldEventInput, AllowConfig>;
  readonly clock: StepFn<C, S, ClockInput, AllowConfig>;
  readonly extension: StepFn<C, S, NamespacedInput, AllowConfig>;
  withScope<
    const CM extends Readonly<Record<string, keyof C & string>>,
    const SM extends Readonly<Record<string, keyof S & string>>,
    NC extends StrRec,
    NS extends StrRec,
  >(
    prefix: string,
    map: { readonly cases: CM; readonly seats: SM },
    fn: (
      sub: BuilderOf<ScopeAliasMap<C, CM>, ScopeAliasMap<S, SM>, AllowConfig>,
    ) => BuilderOf<NC, NS, AllowConfig>,
  ): BuilderOf<C, S, AllowConfig>;
  build(): ScenarioV1;
}

export type StoryScenarioBuilder<C extends StrRec, S extends StrRec> = ScenarioBuilderBase<
  C,
  S,
  false
>;

export interface ScenarioBuilder<C extends StrRec, S extends StrRec> extends ScenarioBuilderBase<
  C,
  S,
  true
> {
  config(config: ScenarioConfigInput): ScenarioBuilder<C, S>;
}
