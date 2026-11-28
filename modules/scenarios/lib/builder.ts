import * as Schema from "effect/Schema";
import type { TelarSpecV1 } from "../../protocols/index.ts";
import { NonNegativeInt, StoryId } from "./types.ts";
import type * as T from "./types.ts";

const ClockInputSchema = Schema.Union([
  Schema.Struct({ at: Schema.String.pipe(Schema.check(Schema.isMinLength(20))) }),
  Schema.Struct({ advanceMs: NonNegativeInt }),
]);
const decodeClockInput = Schema.decodeUnknownSync(ClockInputSchema);
const decodeStoryList = Schema.decodeUnknownSync(Schema.NonEmptyArray(StoryId));

function validateConfigInput(config: T.ScenarioConfigInput): T.ScenarioConfigInput {
  if (
    typeof config === "string"
      ? config.length === 0
      : typeof config !== "object" || config === null || Array.isArray(config)
  ) {
    throw new Error("Scenario config must be a non-empty path or object");
  }
  return config;
}

function toWireDeclAlias(alias: string): string {
  if (!alias.startsWith("$") || alias.length === 1 || alias[1] === "$") {
    throw new Error(`Invalid scenario alias ${JSON.stringify(alias)}`);
  }
  return alias.slice(1);
}

const toWireRefAlias = (alias: string): string => `$${toWireDeclAlias(alias)}`;

function registerAliases(
  existing: ReadonlySet<string>,
  aliases: readonly string[],
): ReadonlySet<string> {
  const next = new Set(existing);
  for (const alias of aliases) {
    const decl = toWireDeclAlias(alias);
    if (next.has(decl)) {
      throw new Error(`Duplicate scenario alias ${JSON.stringify(`$${decl}`)}`);
    }
    next.add(decl);
  }
  return next;
}

const omitUndefined = (
  entries: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));

function mapAliasKeys<V>(
  record: Readonly<Partial<Record<string, V>>> | undefined,
  transform: (value: V) => unknown = (value) => value,
): Readonly<Record<string, unknown>> | undefined {
  if (record === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(record)
      .filter((entry): entry is [string, V] => entry[1] !== undefined)
      .map(([key, value]) => [toWireRefAlias(key), transform(value)]),
  );
}

function normalizeViewExpect(view: T.ViewExpect<string>): Readonly<Record<string, unknown>> {
  return omitUndefined({
    visibleCases: view.visibleCases?.map(toWireRefAlias),
    hiddenCases: view.hiddenCases?.map(toWireRefAlias),
    caseData: mapAliasKeys(view.caseData),
  });
}

function normalizeExpect<C extends Record<string, string>, S extends Record<string, string>>(
  expect: T.StepExpect<C, S> | undefined,
): Readonly<Record<string, unknown>> | undefined {
  if (expect === undefined) return undefined;
  return omitUndefined({
    result: expect.result,
    states: mapAliasKeys(expect.states),
    phases: mapAliasKeys(expect.phases),
    data: mapAliasKeys(expect.data),
    debts: mapAliasKeys(expect.debts),
    seatDebts: mapAliasKeys(expect.seatDebts, (items) =>
      items.map((item) => ({ ...item, case: toWireRefAlias(item.case) })),
    ),
    views: mapAliasKeys(expect.views, normalizeViewExpect),
    trail: expect.trail,
    world: expect.world,
    extensions: expect.extensions,
  });
}

function normalizeBindMap(
  bind: Readonly<Record<string, T.StepBindingDescriptor<Record<string, string>>>>,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  return Object.fromEntries(
    Object.entries(bind).map(([alias, desc]) => [
      toWireDeclAlias(alias),
      desc.kind === "case"
        ? { ...desc, ...(desc.parent !== undefined ? { parent: toWireRefAlias(desc.parent) } : {}) }
        : { ...desc, ...(desc.case !== undefined ? { case: toWireRefAlias(desc.case) } : {}) },
    ]),
  );
}

function makeOpenInput<C extends Record<string, string>>(
  input: T.OpenInput<C, string>,
  alias?: string,
): Readonly<Record<string, unknown>> {
  return omitUndefined({
    kind: "open",
    protocol: input.protocol,
    parent: input.parent !== undefined ? toWireRefAlias(input.parent) : undefined,
    forRole: input.forRole,
    scope: input.scope,
    data: input.data,
    as: alias !== undefined ? toWireDeclAlias(alias) : undefined,
  });
}

function makeStep(
  input: Readonly<Record<string, unknown>>,
  expect: Readonly<Record<string, unknown>> | undefined,
  note: string | undefined,
  bind?: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): T.ScenarioStepV1 {
  return {
    ...(note !== undefined ? { note } : {}),
    input,
    ...(bind !== undefined ? { bind } : {}),
    ...(expect !== undefined ? { expect } : {}),
  };
}

interface BuilderState {
  readonly id: T.ScenarioId;
  readonly title: string;
  readonly stories?: readonly T.StoryId[];
  readonly spec: string | TelarSpecV1;
  readonly config?: T.ScenarioConfigInput;
  readonly world?: T.WorldConfig;
  readonly aliases: ReadonlySet<string>;
  readonly steps: readonly T.ScenarioStepV1[];
}

function createBuilder<C extends Record<string, string>, S extends Record<string, string>>(
  state: BuilderState,
): T.ScenarioBuilder<C, S> {
  const push = <NC extends Record<string, string> = C, NS extends Record<string, string> = S>(
    step: T.ScenarioStepV1,
    aliases: ReadonlySet<string> = state.aliases,
  ): T.ScenarioBuilder<NC, NS> =>
    createBuilder<NC, NS>({ ...state, aliases, steps: [...state.steps, step] });

  const emit = (
    input: Readonly<Record<string, unknown>>,
    expect: T.StepExpect<C, S> | undefined,
    note: string | undefined,
  ): T.ScenarioBuilder<C, S> => push(makeStep(input, normalizeExpect(expect), note));

  function answerImpl(input: T.AnswerInput<C, S>): T.ScenarioBuilder<C, S>;
  function answerImpl<const E extends T.StepExpect<C, S> = T.StepExpect<C, S>>(
    input: T.AnswerInput<C, S>,
    options: {
      readonly note?: string;
      readonly bind?: never;
      readonly expect?: T.ExactStepExpect<C, S, E>;
    },
  ): T.ScenarioBuilder<C, S>;
  function answerImpl<
    const B extends T.StepBindMap<C>,
    const E extends T.StepExpect<C & T.BoundCasesFrom<B>, S & T.BoundSeatsFrom<B>> = T.StepExpect<
      C & T.BoundCasesFrom<B>,
      S & T.BoundSeatsFrom<B>
    >,
  >(
    input: T.AnswerInput<C, S>,
    options: {
      readonly note?: string;
      readonly bind: T.LiteralBindMap<C, B, S>;
      readonly expect?: T.ExactStepExpect<C & T.BoundCasesFrom<B>, S & T.BoundSeatsFrom<B>, E>;
    },
  ): T.ScenarioBuilder<C & T.BoundCasesFrom<B>, S & T.BoundSeatsFrom<B>>;
  function answerImpl(
    input: T.AnswerInput<C, S>,
    options?: {
      readonly note?: string;
      readonly bind?: T.StepBindMap<C>;
      readonly expect?: T.StepExpect<Record<string, string>, Record<string, string>>;
    },
  ): T.ScenarioBuilder<Record<string, string>, Record<string, string>> {
    const nextAliases =
      options?.bind !== undefined
        ? registerAliases(state.aliases, Object.keys(options.bind))
        : state.aliases;
    const wireBind = options?.bind !== undefined ? normalizeBindMap(options.bind) : undefined;
    return push<Record<string, string>, Record<string, string>>(
      makeStep(
        {
          kind: "answer",
          case: toWireRefAlias(input.case),
          seat: toWireRefAlias(input.seat),
          payload: input.payload,
        },
        normalizeExpect(options?.expect),
        options?.note,
        wireBind,
      ),
      nextAliases,
    );
  }

  return {
    world: (world) => createBuilder<C, S>({ ...state, world }),
    config: (config) => createBuilder<C, S>({ ...state, config: validateConfigInput(config) }),
    open(alias, input, expect, note) {
      const nextAliases = registerAliases(state.aliases, [alias]);
      return push(
        makeStep(makeOpenInput(input, alias), normalizeExpect(expect), note),
        nextAliases,
      );
    },
    openUnbound: (input, expect, note) => emit(makeOpenInput(input), expect, note),
    bindSeat(alias, input, expect, note) {
      const nextAliases = registerAliases(state.aliases, [alias]);
      const wireInput: Readonly<Record<string, unknown>> =
        input.binding === "case"
          ? {
              kind: "bind-seat",
              binding: "case",
              role: input.role,
              case: toWireRefAlias(input.case),
              as: toWireDeclAlias(alias),
            }
          : { kind: "bind-seat", ...input, as: toWireDeclAlias(alias) };
      return push(makeStep(wireInput, normalizeExpect(expect), note), nextAliases);
    },
    closeSeat: (seat, expect, note) =>
      emit({ kind: "close-seat", seat: toWireRefAlias(seat) }, expect, note),
    roleAvailability: (input, expect, note) =>
      emit({ kind: "role-availability", ...input }, expect, note),
    answer: answerImpl,
    message: (input, expect, note) =>
      emit(
        {
          kind: "message",
          case: toWireRefAlias(input.case),
          seat: toWireRefAlias(input.seat),
          toRole: input.toRole,
          messageKind: input.messageKind,
          payload: input.payload,
        },
        expect,
        note,
      ),
    cancel: (input, expect, note) =>
      emit(
        { kind: "cancel", case: toWireRefAlias(input.case), reason: input.reason },
        expect,
        note,
      ),
    worldEvent: (event, expect, note) => emit({ kind: "world-event", event }, expect, note),
    clock: (input, expect, note) =>
      emit(
        { kind: "clock", ...decodeClockInput(input, { onExcessProperty: "error" }) },
        expect,
        note,
      ),
    extension: (input, expect, note) => emit(input, expect, note),
    build(): T.ScenarioV1 {
      const [first, ...rest] = state.steps;
      if (first === undefined) {
        throw new Error(`Scenario ${state.id} must declare at least one step`);
      }
      return {
        format: "telar.scenario/1",
        id: state.id,
        title: state.title,
        ...(state.stories !== undefined ? { stories: state.stories } : {}),
        spec: state.spec,
        ...(state.config !== undefined ? { config: state.config } : {}),
        ...(state.world !== undefined ? { world: state.world } : {}),
        steps: [first, ...rest],
      };
    },
  };
}

export function scenario(init: {
  readonly id: T.ScenarioId;
  readonly title: string;
  readonly spec: string | TelarSpecV1;
  readonly stories?: never;
}): T.ScenarioBuilder<T.EmptyBindings, T.EmptyBindings> {
  if ("stories" in init && init.stories !== undefined) {
    throw new Error("Engine-fixture scenario() forbids stories; use storyScenario() with origin");
  }
  return createBuilder({ ...init, aliases: new Set<string>(), steps: [] });
}

export function storyScenario(init: {
  readonly id: T.ScenarioId;
  readonly title: string;
  readonly stories: readonly [T.StoryId, ...T.StoryId[]];
  readonly origin: T.ScenarioConfigOrigin;
}): T.ScenarioBuilder<T.EmptyBindings, T.EmptyBindings> {
  const stories = decodeStoryList(init.stories);
  const base = { id: init.id, title: init.title, stories, aliases: new Set<string>(), steps: [] };
  if (init.origin.kind === "plugin-config") {
    return createBuilder({
      ...base,
      config: validateConfigInput(init.origin.config),
      spec: init.origin.spec,
    });
  }
  if (init.origin.configId.length === 0) {
    throw new Error("Compiled-from-config story scenario requires a non-empty configId");
  }
  return createBuilder({ ...base, spec: init.origin.spec });
}
