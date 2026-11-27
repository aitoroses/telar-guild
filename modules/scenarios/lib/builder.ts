import type { TelarSpecV1 } from "../../protocols/index.ts";
import type {
  BindSeatInput,
  BoundCasesFrom,
  BoundSeatsFrom,
  ClockInput,
  EmptyBindings,
  LiteralAlias,
  LiteralBindMap,
  NamespacedInput,
  OpenInput,
  ScenarioBuilder,
  ScenarioId,
  ScenarioStepV1,
  ScenarioV1,
  StepBindMap,
  StepBindingDescriptor,
  StepExpect,
  StoryId,
  ViewExpect,
  WorldConfig,
  WorldEventInput,
} from "./types.ts";

function toWireDeclAlias(alias: string): string {
  const name = alias.startsWith("$") ? alias.slice(1) : alias;
  if (name.length === 0 || name.startsWith("$")) {
    throw new Error(`Invalid scenario alias ${JSON.stringify(alias)}`);
  }
  return name;
}

const toWireRefAlias = (alias: string): string => `$${toWireDeclAlias(alias)}`;

function mapAliasKeys<T>(
  record: Readonly<Partial<Record<string, T>>> | undefined,
  transform: (value: T) => unknown = (value) => value,
): Readonly<Record<string, unknown>> | undefined {
  if (record === undefined) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      out[toWireRefAlias(key)] = transform(value);
    }
  }
  return out;
}

function omitUndefined(
  entries: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function normalizeViewExpect(view: ViewExpect<string>): Readonly<Record<string, unknown>> {
  return omitUndefined({
    visibleCases: view.visibleCases?.map(toWireRefAlias),
    hiddenCases: view.hiddenCases?.map(toWireRefAlias),
    caseData: mapAliasKeys(view.caseData),
  });
}

function normalizeExpect<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
>(expect: StepExpect<Cases, Seats> | undefined): Readonly<Record<string, unknown>> | undefined {
  if (expect === undefined) {
    return undefined;
  }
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
  bind: Readonly<Record<string, StepBindingDescriptor<Record<string, string>>>>,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const out: Record<string, Readonly<Record<string, unknown>>> = {};
  for (const [alias, desc] of Object.entries(bind)) {
    out[toWireDeclAlias(alias)] =
      desc.kind === "case"
        ? { ...desc, ...(desc.parent !== undefined ? { parent: toWireRefAlias(desc.parent) } : {}) }
        : { ...desc, ...(desc.case !== undefined ? { case: toWireRefAlias(desc.case) } : {}) };
  }
  return out;
}

function makeOpenInput<Cases extends Record<string, string>>(
  input: OpenInput<Cases, string>,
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
): ScenarioStepV1 {
  return {
    ...(note !== undefined ? { note } : {}),
    input,
    ...(bind !== undefined ? { bind } : {}),
    ...(expect !== undefined ? { expect } : {}),
  };
}

interface BuilderState {
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories?: readonly StoryId[];
  readonly spec: string | TelarSpecV1;
  readonly config?: string | Readonly<Record<string, unknown>>;
  readonly world?: WorldConfig;
  readonly steps: readonly ScenarioStepV1[];
}

function createBuilder<Cases extends Record<string, string>, Seats extends Record<string, string>>(
  state: BuilderState,
): ScenarioBuilder<Cases, Seats> {
  const push = <
    NextCases extends Record<string, string> = Cases,
    NextSeats extends Record<string, string> = Seats,
  >(
    step: ScenarioStepV1,
  ): ScenarioBuilder<NextCases, NextSeats> =>
    createBuilder<NextCases, NextSeats>({ ...state, steps: [...state.steps, step] });

  function answerImpl(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    options?: { readonly note?: string; readonly expect?: StepExpect<Cases, Seats> },
  ): ScenarioBuilder<Cases, Seats>;
  function answerImpl<const Bind extends StepBindMap<Cases>>(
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
  function answerImpl(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    options?: {
      readonly note?: string;
      readonly bind?: StepBindMap<Cases>;
      readonly expect?: StepExpect<Record<string, string>, Record<string, string>>;
    },
  ): ScenarioBuilder<Record<string, string>, Record<string, string>> {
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
    );
  }

  return {
    world: (world) => createBuilder<Cases, Seats>({ ...state, world }),
    config: (config) => createBuilder<Cases, Seats>({ ...state, config }),
    open<const Alias extends string, P extends string>(
      alias: LiteralAlias<Alias>,
      input: OpenInput<Cases, P>,
      expect?: StepExpect<Cases & Record<Alias, P>, Seats>,
      note?: string,
    ) {
      return push<Cases & Record<Alias, P>>(
        makeStep(makeOpenInput(input, alias), normalizeExpect(expect), note),
      );
    },
    openUnbound: (input, expect, note) =>
      push(makeStep(makeOpenInput(input), normalizeExpect(expect), note)),
    bindSeat<const Alias extends string, R extends string>(
      alias: LiteralAlias<Alias>,
      input: BindSeatInput<Cases, R>,
      expect?: StepExpect<Cases, Seats & Record<Alias, R>>,
      note?: string,
    ) {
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
      return push<Cases, Seats & Record<Alias, R>>(
        makeStep(wireInput, normalizeExpect(expect), note),
      );
    },
    closeSeat: (seat, expect, note) =>
      push(
        makeStep({ kind: "close-seat", seat: toWireRefAlias(seat) }, normalizeExpect(expect), note),
      ),
    roleAvailability: (input, expect, note) =>
      push(makeStep({ kind: "role-availability", ...input }, normalizeExpect(expect), note)),
    answer: answerImpl,
    message: (input, expect, note) =>
      push(
        makeStep(
          {
            kind: "message",
            case: toWireRefAlias(input.case),
            seat: toWireRefAlias(input.seat),
            toRole: input.toRole,
            messageKind: input.messageKind,
            payload: input.payload,
          },
          normalizeExpect(expect),
          note,
        ),
      ),
    cancel: (input, expect, note) =>
      push(
        makeStep(
          { kind: "cancel", case: toWireRefAlias(input.case), reason: input.reason },
          normalizeExpect(expect),
          note,
        ),
      ),
    worldEvent: (event: WorldEventInput, expect, note) =>
      push(makeStep({ kind: "world-event", event }, normalizeExpect(expect), note)),
    clock: (input: ClockInput, expect, note) =>
      push(makeStep({ kind: "clock", ...input }, normalizeExpect(expect), note)),
    extension: (input: NamespacedInput, expect, note) =>
      push(makeStep(input, normalizeExpect(expect), note)),
    build(): ScenarioV1 {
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
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories?: readonly StoryId[];
  readonly spec: string | TelarSpecV1;
}): ScenarioBuilder<EmptyBindings, EmptyBindings> {
  return createBuilder<EmptyBindings, EmptyBindings>({ ...init, steps: [] });
}
