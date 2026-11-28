import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { isAdmittedGuildConfig, type AdmittedGuildConfig } from "../../config/index.ts";
import type { ResolveTelarOptions } from "../../primitives/index.ts";
import {
  SchemaValidationError,
  guildInstallation,
  isIsoUtcTimestamp,
  nextInstallation,
  validateAgainstPublishedSchema,
  type CompiledSpec,
  type SchemaValidationIssue,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import { NonNegativeInt, StoryId } from "./types.ts";
import type * as T from "./types.ts";

const compiledGuildSpecs = new WeakMap<AdmittedGuildConfig, CompiledSpec>();
const compiledNextSpecs = new WeakMap<AdmittedGuildConfig, CompiledSpec>();

function compiledSpecForConfig(config: AdmittedGuildConfig, next = false): CompiledSpec {
  const cache = next ? compiledNextSpecs : compiledGuildSpecs;
  const cached = cache.get(config);
  if (cached !== undefined) return cached;
  const compiled = next ? nextInstallation(config) : guildInstallation(config);
  cache.set(config, compiled);
  return compiled;
}

const decNonNeg = Schema.decodeUnknownSync(NonNegativeInt);
const decStories = Schema.decodeUnknownSync(Schema.NonEmptyArray(StoryId));
type Rec = Readonly<Record<string, unknown>>;
type StrRec = Record<string, string>;
const isRec = (v: unknown): v is Rec => Predicate.isObject(v) && !Array.isArray(v);
const join = (b: string, s: string): string => (b ? `${b}.${s}` : s);
const each = (v: unknown, fn: (el: unknown, j: number) => void): void => {
  if (Array.isArray(v)) v.forEach(fn);
};
const recEntries = (v: unknown): [string, unknown][] => (isRec(v) ? Object.entries(v) : []);

function checkEmbedded(
  val: unknown,
  aliases: ReadonlyMap<string, "case" | "seat">,
  at: string,
  out: SchemaValidationIssue[],
): void {
  if (typeof val === "string") {
    if (val.startsWith("$") && !aliases.has(val.slice(1))) {
      out.push({ path: at, message: `unbound alias ${JSON.stringify(val)}` });
    }
  } else if (Array.isArray(val)) {
    val.forEach((el, i) => checkEmbedded(el, aliases, `${at}[${i}]`, out));
  } else if (isRec(val)) {
    for (const [k, v] of Object.entries(val)) {
      if (k !== "$absent" && k !== "$contains") checkEmbedded(v, aliases, join(at, k), out);
    }
  }
}

function hasCycle(start: string, first: string, parents: ReadonlyMap<string, string>): boolean {
  let cur: string | undefined = first;
  const seen = new Set<string>();
  while (cur !== undefined && !seen.has(cur)) {
    seen.add(cur);
    if (cur === start) return true;
    cur = parents.get(cur);
  }
  return false;
}

function validateScenarioAliases(raw: unknown): void {
  if (!isRec(raw) || !Array.isArray(raw["steps"])) return;
  const aliases = new Map<string, "case" | "seat">();
  const out: SchemaValidationIssue[] = [];
  const bind = (n: unknown, kind: "case" | "seat", at: string): void => {
    if (typeof n !== "string") return;
    if (n.startsWith("$") || aliases.has(n)) out.push({ path: at, message: `bad alias ${n}` });
    else aliases.set(n, kind);
  };
  const ref = (v: unknown, kind: "case" | "seat", at: string): void => {
    if (typeof v === "string" && (!v.startsWith("$") || aliases.get(v.slice(1)) !== kind)) {
      out.push({ path: at, message: `unbound ${kind} alias ${JSON.stringify(v)}` });
    }
  };
  const checkBox = (box: unknown, base: string): void => {
    if (!isRec(box)) return;
    for (const k of ["contains", "sequence", "absent"] as const) {
      each(box[k], (m, j) => checkEmbedded(m, aliases, `${base}.${k}[${j}]`, out));
    }
    each(box["counts"], (c, j) => {
      if (isRec(c)) checkEmbedded(c["match"], aliases, `${base}.counts[${j}].match`, out);
    });
  };
  raw["steps"].forEach((step: unknown, i) => {
    if (!isRec(step)) return;
    const sp = `steps[${i}]`;
    const inp = isRec(step["input"]) ? step["input"] : undefined;
    if (inp) {
      const [ip, k] = [`${sp}.input`, inp["kind"]];
      if (k === "open") {
        ref(inp["parent"], "case", `${ip}.parent`);
        bind(inp["as"], "case", `${ip}.as`);
      } else if (k === "bind-seat") {
        ref(inp["case"], "case", `${ip}.case`);
        bind(inp["as"], "seat", `${ip}.as`);
      } else if (k === "close-seat") ref(inp["seat"], "seat", `${ip}.seat`);
      else if (k === "cancel") ref(inp["case"], "case", `${ip}.case`);
      else if (k === "answer" || k === "message") {
        ref(inp["case"], "case", `${ip}.case`);
        ref(inp["seat"], "seat", `${ip}.seat`);
      }
    }
    const bEntries = recEntries(step["bind"]).filter((e): e is [string, Rec] => isRec(e[1]));
    if (bEntries.length > 0) {
      const [bp, parents] = [`${sp}.bind`, new Map<string, string>()];
      for (const [a, d] of bEntries) {
        if (d["kind"] === "case" || d["kind"] === "seat") bind(a, d["kind"], `${bp}.${a}`);
      }
      for (const [a, d] of bEntries) {
        if (d["kind"] === "case") {
          ref(d["parent"], "case", `${bp}.${a}.parent`);
          if (typeof d["parent"] === "string" && d["parent"].startsWith("$")) {
            parents.set(a, d["parent"].slice(1));
          }
        } else if (d["kind"] === "seat") ref(d["case"], "case", `${bp}.${a}.case`);
      }
      for (const [a, p] of parents) {
        if (p === a || hasCycle(a, p, parents)) {
          out.push({ path: `${bp}.${a}.parent`, message: `cyclic parent ${a}` });
        }
      }
    }
    if (!isRec(step["expect"])) return;
    const [ex, ep] = [step["expect"], `${sp}.expect`];
    for (const f of ["states", "phases", "data", "debts"] as const) {
      for (const [k, v] of recEntries(ex[f])) {
        ref(k, "case", `${ep}.${f}.${k}`);
        if (f === "data") checkEmbedded(v, aliases, `${ep}.data.${k}`, out);
      }
    }
    for (const [s, items] of recEntries(ex["seatDebts"])) {
      ref(s, "seat", `${ep}.seatDebts.${s}`);
      each(items, (it, j) => {
        if (isRec(it)) ref(it["case"], "case", `${ep}.seatDebts.${s}[${j}].case`);
      });
    }
    for (const [s, v] of recEntries(ex["views"])) {
      ref(s, "seat", `${ep}.views.${s}`);
      if (!isRec(v)) continue;
      each(v["visibleCases"], (c, j) => ref(c, "case", `${ep}.views.${s}.visibleCases[${j}]`));
      each(v["hiddenCases"], (c, j) => ref(c, "case", `${ep}.views.${s}.hiddenCases[${j}]`));
      for (const [c, cd] of recEntries(v["caseData"])) {
        ref(c, "case", `${ep}.views.${s}.caseData.${c}`);
        checkEmbedded(cd, aliases, `${ep}.views.${s}.caseData.${c}`, out);
      }
    }
    checkBox(ex["trail"], `${ep}.trail`);
    if (isRec(ex["world"])) {
      each(ex["world"]["awaitedChecks"], (c, j) => {
        if (isRec(c))
          checkEmbedded(c["args"], aliases, `${ep}.world.awaitedChecks[${j}].args`, out);
      });
      checkBox(ex["world"]["calls"], `${ep}.world.calls`);
    }
  });
  if (out.length > 0) throw new SchemaValidationError(out);
}

export function validateScenarioAgainstPublishedSchema(
  scenarioValue: unknown,
  options?: ResolveTelarOptions,
): void {
  validateAgainstPublishedSchema("telar.scenario.v1.schema.json", scenarioValue, options);
  validateScenarioAliases(scenarioValue);
}

const checkCfg = (cfg: T.ScenarioConfigInput): T.ScenarioConfigInput => {
  if (typeof cfg === "string" ? cfg.length === 0 : !isRec(cfg)) throw new Error("Invalid config");
  return cfg;
};
const declAlias = (a: string): string => {
  if (!a.startsWith("$") || a.length === 1 || a[1] === "$") throw new Error(`Invalid alias ${a}`);
  return a.slice(1);
};
const refAlias = (a: string): string => `$${declAlias(a)}`;
function addAliases(prev: ReadonlySet<string>, items: readonly string[]): ReadonlySet<string> {
  const next = new Set(prev);
  for (const a of items) {
    const d = declAlias(a);
    if (next.has(d)) throw new Error(`Duplicate scenario alias $${d}`);
    next.add(d);
  }
  return next;
}
const omitUndef = (r: Rec): Rec =>
  Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined));
const mapKeys = <V>(
  rec: Readonly<Partial<Record<string, V>>> | undefined,
  fn: (v: V) => unknown = (v) => v,
): Rec | undefined =>
  rec
    ? Object.fromEntries(
        Object.entries(rec)
          .filter((e): e is [string, V] => e[1] !== undefined)
          .map(([k, v]) => [refAlias(k), fn(v)]),
      )
    : undefined;

const normExpect = <C extends StrRec, S extends StrRec>(
  ex: T.StepExpect<C, S> | undefined,
): Rec | undefined =>
  ex === undefined
    ? undefined
    : omitUndef({
        result: ex.result,
        states: mapKeys(ex.states),
        phases: mapKeys(ex.phases),
        data: mapKeys(ex.data),
        debts: mapKeys(ex.debts),
        seatDebts: mapKeys(ex.seatDebts, (items) =>
          items.map((it) => ({ ...it, case: refAlias(it.case) })),
        ),
        views: mapKeys(ex.views, (v) =>
          omitUndef({
            visibleCases: v.visibleCases?.map(refAlias),
            hiddenCases: v.hiddenCases?.map(refAlias),
            caseData: mapKeys(v.caseData),
          }),
        ),
        trail: ex.trail,
        world: ex.world,
        extensions: ex.extensions,
      });

const normBind = (
  bind: Readonly<Record<string, T.StepBindingDescriptor<StrRec>>>,
): Readonly<Record<string, Rec>> =>
  Object.fromEntries(
    Object.entries(bind).map(([a, d]) => [
      declAlias(a),
      d.kind === "case"
        ? omitUndef({ ...d, parent: d.parent ? refAlias(d.parent) : undefined })
        : omitUndef({ ...d, case: d.case ? refAlias(d.case) : undefined }),
    ]),
  );

const openInput = <C extends StrRec>(i: T.OpenInput<C, string>, a?: string): Rec =>
  omitUndef({
    kind: "open",
    ...i,
    parent: i.parent ? refAlias(i.parent) : undefined,
    as: a ? declAlias(a) : undefined,
  });

const mkStep = (
  input: Rec,
  expect: Rec | undefined,
  note: string | undefined,
  bind?: Readonly<Record<string, Rec>>,
): T.ScenarioStepV1 => ({
  ...(note !== undefined ? { note } : {}),
  input,
  ...(bind !== undefined ? { bind } : {}),
  ...(expect !== undefined ? { expect } : {}),
});

type BuilderState = {
  readonly id: T.ScenarioId;
  readonly title: string;
  readonly stories?: readonly T.StoryId[];
  readonly spec: string | TelarSpecV1;
  readonly config?: T.ScenarioConfigInput;
  readonly world?: T.WorldConfig;
  readonly aliases: ReadonlySet<string>;
  readonly steps: readonly T.ScenarioStepV1[];
};

function createCoreBuilder<C extends StrRec, S extends StrRec, AllowConfig extends boolean>(
  state: BuilderState,
  wrap: <NC extends StrRec, NS extends StrRec>(
    next: BuilderState,
  ) => AllowConfig extends true ? T.ScenarioBuilder<NC, NS> : T.StoryScenarioBuilder<NC, NS>,
): T.ScenarioBuilderBase<C, S, AllowConfig> {
  type Out<NC extends StrRec, NS extends StrRec> = AllowConfig extends true
    ? T.ScenarioBuilder<NC, NS>
    : T.StoryScenarioBuilder<NC, NS>;
  const push = <NC extends StrRec = C, NS extends StrRec = S>(
    step: T.ScenarioStepV1,
    aliases = state.aliases,
  ): Out<NC, NS> => wrap<NC, NS>({ ...state, aliases, steps: [...state.steps, step] });
  const emit = (input: Rec, ex: T.StepExpect<C, S> | undefined, note: string | undefined) =>
    push(mkStep(input, normExpect(ex), note));

  type BC<B extends T.StepBindMap<C>> = C & T.BoundCasesFrom<B>;
  type BS<B extends T.StepBindMap<C>> = S & T.BoundSeatsFrom<B>;
  function answerImpl(input: T.AnswerInput<C, S>): Out<C, S>;
  function answerImpl<const E extends T.StepExpect<C, S> = T.StepExpect<C, S>>(
    input: T.AnswerInput<C, S>,
    options: {
      readonly note?: string;
      readonly bind?: never;
      readonly expect?: T.ExactStepExpect<C, S, E>;
    },
  ): Out<C, S>;
  function answerImpl<
    const B extends T.StepBindMap<C>,
    const E extends T.StepExpect<BC<B>, BS<B>> = T.StepExpect<BC<B>, BS<B>>,
  >(
    input: T.AnswerInput<C, S>,
    options: {
      readonly note?: string;
      readonly bind: T.LiteralBindMap<C, B, S>;
      readonly expect?: T.ExactStepExpect<BC<B>, BS<B>, E>;
    },
  ): Out<BC<B>, BS<B>>;
  function answerImpl(
    input: T.AnswerInput<C, S>,
    options?: {
      readonly note?: string;
      readonly bind?: T.StepBindMap<C>;
      readonly expect?: T.StepExpect<StrRec, StrRec>;
    },
  ): Out<StrRec, StrRec> {
    const next = options?.bind
      ? addAliases(state.aliases, Object.keys(options.bind))
      : state.aliases;
    return push<StrRec, StrRec>(
      mkStep(
        { kind: "answer", ...input, case: refAlias(input.case), seat: refAlias(input.seat) },
        normExpect(options?.expect),
        options?.note,
        options?.bind ? normBind(options.bind) : undefined,
      ),
      next,
    );
  }

  return {
    world: (world) => wrap<C, S>({ ...state, world }),
    open: (a, i, ex, note) =>
      push(mkStep(openInput(i, a), normExpect(ex), note), addAliases(state.aliases, [a])),
    openUnbound: (i, ex, note) => emit(openInput(i), ex, note),
    bindSeat: (a, i, ex, note) =>
      push(
        mkStep(
          i.binding === "case"
            ? { kind: "bind-seat", ...i, case: refAlias(i.case), as: declAlias(a) }
            : { kind: "bind-seat", ...i, as: declAlias(a) },
          normExpect(ex),
          note,
        ),
        addAliases(state.aliases, [a]),
      ),
    closeSeat: (seat, ex, note) => emit({ kind: "close-seat", seat: refAlias(seat) }, ex, note),
    roleAvailability: (i, ex, note) => emit({ kind: "role-availability", ...i }, ex, note),
    answer: answerImpl,
    message: (i, ex, note) =>
      emit({ kind: "message", ...i, case: refAlias(i.case), seat: refAlias(i.seat) }, ex, note),
    cancel: (i, ex, note) =>
      emit({ kind: "cancel", case: refAlias(i.case), reason: i.reason }, ex, note),
    worldEvent: (event, ex, note) => emit({ kind: "world-event", event }, ex, note),
    clock: (i, ex, note) => {
      const hasAt = "at" in i && i.at !== undefined;
      if (hasAt === ("advanceMs" in i && i.advanceMs !== undefined)) {
        throw new Error("ClockInput requires exactly one of at or advanceMs");
      }
      if (!hasAt) return emit({ kind: "clock", advanceMs: decNonNeg(i.advanceMs) }, ex, note);
      if (typeof i.at !== "string" || !isIsoUtcTimestamp(i.at)) {
        throw new SchemaValidationError([
          {
            path: `steps[${state.steps.length}].input.at`,
            message: "invalid UTC ISO-8601 timestamp",
          },
        ]);
      }
      return emit({ kind: "clock", at: i.at }, ex, note);
    },
    extension: (i, ex, note) => emit(i, ex, note),
    build(): T.ScenarioV1 {
      const [first, ...rest] = state.steps;
      if (first === undefined)
        throw new Error(`Scenario ${state.id} must declare at least one step`);
      const built: T.ScenarioV1 = {
        format: "telar.scenario/1",
        id: state.id,
        title: state.title,
        spec: state.spec,
        ...(state.stories !== undefined ? { stories: state.stories } : {}),
        ...(state.config !== undefined ? { config: state.config } : {}),
        ...(state.world !== undefined ? { world: state.world } : {}),
        steps: [first, ...rest],
      };
      validateScenarioAgainstPublishedSchema(built);
      return built;
    },
  };
}

function createBuilder<C extends StrRec, S extends StrRec>(
  state: BuilderState,
): T.ScenarioBuilder<C, S> {
  return {
    ...createCoreBuilder<C, S, true>(state, createBuilder),
    config: (config) => createBuilder<C, S>({ ...state, config: checkCfg(config) }),
  };
}

function createStoryBuilder<C extends StrRec, S extends StrRec>(
  state: BuilderState,
): T.StoryScenarioBuilder<C, S> {
  return createCoreBuilder<C, S, false>(state, createStoryBuilder);
}

export function scenario(init: {
  readonly id: T.ScenarioId;
  readonly title: string;
  readonly spec: string | TelarSpecV1;
  readonly stories?: never;
}): T.ScenarioBuilder<T.EmptyBindings, T.EmptyBindings> {
  if ("stories" in init && init.stories !== undefined) {
    throw new Error("Engine-fixture scenario() forbids stories");
  }
  return createBuilder({ ...init, aliases: new Set<string>(), steps: [] });
}

export function storyScenario(init: {
  readonly id: T.ScenarioId;
  readonly title: string;
  readonly stories: readonly [T.StoryId, ...T.StoryId[]];
  readonly origin: T.ScenarioConfigOrigin;
}): T.StoryScenarioBuilder<T.EmptyBindings, T.EmptyBindings> {
  const origin = init.origin;
  const config = origin.config;
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("storyScenario requires an AdmittedGuildConfig (ADR 0033)");
  }
  const base = {
    id: init.id,
    title: init.title,
    stories: decStories(init.stories),
    aliases: new Set<string>(),
    steps: [],
  };
  if (origin.kind === "plugin-config") {
    return createStoryBuilder({ ...base, config: config.raw, spec: origin.spec });
  }
  if ("spec" in origin && origin.spec !== undefined) {
    throw new TypeError(
      "compiled-from-config origin derives its spec from config and forbids a separate spec",
    );
  }
  const buildSpec = origin.installation === "next" ? nextInstallation : guildInstallation;
  const spec =
    origin.judgments === undefined
      ? compiledSpecForConfig(config, origin.installation === "next").spec
      : buildSpec(config, { judgments: origin.judgments }).spec;
  return createStoryBuilder({ ...base, spec });
}
