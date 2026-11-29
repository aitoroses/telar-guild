import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { isAdmittedGuildConfig, type AdmittedGuildConfig } from "../../config/index.ts";
import type { ResolveTelarOptions } from "../../primitives/index.ts";
import {
  SchemaValidationError,
  guildInstallation,
  isIsoUtcTimestamp,
  validateAgainstPublishedSchema,
  type CompiledSpec,
  type SchemaValidationIssue,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import { NonNegativeInt, StoryId, stepId } from "./types.ts";
import type * as T from "./types.ts";

const STEP_NOTE_RE = /^\[id:([a-z0-9][a-z0-9/_.-]*)\](?: ([\s\S]*))?$/;
const SCOPE_PREFIX_RE = /^[a-z0-9][a-z0-9_-]*$/;

export function stepIdOf(step: Pick<T.ScenarioStepV1, "note">): T.StepId | undefined {
  if (typeof step.note !== "string") return undefined;
  const match = STEP_NOTE_RE.exec(step.note);
  return match?.[1] !== undefined ? stepId(match[1]) : undefined;
}

export function stepById<S extends Pick<T.ScenarioStepV1, "note">>(
  sc: { readonly steps: readonly S[] },
  id: string,
): S {
  const target = stepId(id);
  const found = sc.steps.find((s) => stepIdOf(s) === target);
  if (found === undefined) throw new Error(`Scenario has no step with id "${target}"`);
  return found;
}

const compiledGuildSpecs = new WeakMap<AdmittedGuildConfig, CompiledSpec>();

function compiledSpecForConfig(config: AdmittedGuildConfig): CompiledSpec {
  const cached = compiledGuildSpecs.get(config);
  if (cached !== undefined) return cached;
  const compiled = guildInstallation(config);
  compiledGuildSpecs.set(config, compiled);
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

type AliasKind = "case" | "seat" | "message";

function checkEmbedded(
  val: unknown,
  aliases: ReadonlyMap<string, AliasKind>,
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
  const aliases = new Map<string, AliasKind>();
  const out: SchemaValidationIssue[] = [];
  const bind = (n: unknown, kind: AliasKind, at: string): void => {
    if (typeof n !== "string") return;
    if (n.startsWith("$") || aliases.has(n)) out.push({ path: at, message: `bad alias ${n}` });
    else aliases.set(n, kind);
  };
  const ref = (v: unknown, kind: AliasKind, at: string): void => {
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
      else if (k === "read") {
        ref(inp["seat"], "seat", `${ip}.seat`);
        ref(inp["message"], "message", `${ip}.message`);
      } else if (k === "answer" || k === "message") {
        ref(inp["case"], "case", `${ip}.case`);
        ref(inp["seat"], "seat", `${ip}.seat`);
        if (k === "answer" && inp["message"] !== undefined) {
          ref(inp["message"], "message", `${ip}.message`);
        }
      }
    }
    const bEntries = recEntries(step["bind"]).filter((e): e is [string, Rec] => isRec(e[1]));
    if (bEntries.length > 0) {
      const [bp, parents] = [`${sp}.bind`, new Map<string, string>()];
      for (const [a, d] of bEntries) {
        if (d["kind"] === "case" || d["kind"] === "seat" || d["kind"] === "message") {
          bind(a, d["kind"], `${bp}.${a}`);
        }
      }
      for (const [a, d] of bEntries) {
        if (d["kind"] === "case") {
          ref(d["parent"], "case", `${bp}.${a}.parent`);
          if (typeof d["parent"] === "string" && d["parent"].startsWith("$")) {
            parents.set(a, d["parent"].slice(1));
          }
        } else if (d["kind"] === "seat" || d["kind"] === "message") {
          ref(d["case"], "case", `${bp}.${a}.case`);
        }
      }
      for (const [a, p] of parents) {
        if (p === a || hasCycle(a, p, parents)) {
          out.push({ path: `${bp}.${a}.parent`, message: `cyclic parent ${a}` });
        }
      }
    }
    if (!isRec(step["expect"])) return;
    const [ex, ep] = [step["expect"], `${sp}.expect`];
    const checkDebt = (d: unknown, at: string): void => {
      if (isRec(d) && d["message"] !== undefined) ref(d["message"], "message", `${at}.message`);
    };
    for (const f of ["states", "phases", "data", "debts"] as const) {
      for (const [k, v] of recEntries(ex[f])) {
        ref(k, "case", `${ep}.${f}.${k}`);
        if (f === "data") checkEmbedded(v, aliases, `${ep}.data.${k}`, out);
        if (f === "debts") {
          for (const [role, dv] of recEntries(v)) {
            if (Array.isArray(dv))
              dv.forEach((it, j) => checkDebt(it, `${ep}.debts.${k}.${role}[${j}]`));
            else checkDebt(dv, `${ep}.debts.${k}.${role}`);
          }
        }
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

function validateScenarioStepIds(raw: unknown): void {
  if (!isRec(raw) || !Array.isArray(raw["steps"])) return;
  const seen = new Set<string>();
  const out: SchemaValidationIssue[] = [];
  raw["steps"].forEach((step: unknown, i) => {
    if (!isRec(step) || typeof step["note"] !== "string") return;
    const id = stepIdOf({ note: step["note"] });
    if (id === undefined) return;
    if (seen.has(id)) out.push({ path: `steps[${i}].note`, message: `duplicate step id "${id}"` });
    else seen.add(id);
  });
  if (out.length > 0) throw new SchemaValidationError(out);
}

export function validateScenarioAgainstPublishedSchema(
  scenarioValue: unknown,
  options?: ResolveTelarOptions,
): void {
  validateAgainstPublishedSchema("telar.scenario.v1.schema.json", scenarioValue, options);
  validateScenarioAliases(scenarioValue);
  validateScenarioStepIds(scenarioValue);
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

const normExpect = <C extends StrRec, S extends StrRec, M extends StrRec = T.EmptyBindings>(
  ex: T.StepExpect<C, S, M> | undefined,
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

const slug = (v: unknown): string =>
  (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "")
    .replace(/^\$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9/_.-]+/g, "-")
    .replace(/^[^a-z0-9]+|[-_/.]+$/g, "") || "step";

function defaultStepIdBase(input: Rec): string {
  const kind = input["kind"];
  if (kind === "open") {
    return typeof input["as"] === "string"
      ? `open-${slug(input["as"])}`
      : `open-${slug(input["protocol"])}`;
  }
  if (kind === "bind-seat") return `bind-${slug(input["as"])}`;
  if (kind === "close-seat") return `close-seat-${slug(input["seat"])}`;
  if (kind === "role-availability") {
    return `role-${slug(input["role"])}-${input["available"] === true ? "available" : "away"}`;
  }
  if (kind === "answer") {
    const c = slug(input["case"]);
    const p = isRec(input["payload"]) ? input["payload"] : undefined;
    if (p && typeof p["_tag"] === "string") return `answer-${c}-${slug(p["_tag"])}`;
    if (p && typeof p["option"] === "string") return `answer-${c}-${slug(p["option"])}`;
    if (p && typeof p["head"] === "string") return `answer-${c}-result-${slug(p["head"])}`;
    if (p && p["estimatedLines"] !== undefined) return `answer-${c}-design`;
    if (p && p["scenarios"] !== undefined) return `answer-${c}-proof`;
    return `answer-${c}-${slug(input["seat"])}`;
  }
  if (kind === "message") return `message-${slug(input["case"])}-${slug(input["messageKind"])}`;
  if (kind === "read") return `read-${slug(input["seat"])}-${slug(input["message"])}`;
  if (kind === "cancel") return `cancel-${slug(input["case"])}`;
  if (kind === "world-event") {
    const ev = isRec(input["event"]) ? input["event"] : undefined;
    if (ev?.["kind"] === "check") {
      const args = isRec(ev["args"]) ? ev["args"] : undefined;
      const head = args && typeof args["head"] === "string" ? `-${slug(args["head"])}` : "";
      return `check-${slug(ev["check"])}${head}-${ev["ok"] === true ? "ok" : "fail"}`;
    }
    if (ev?.["kind"] === "source") return `source-${slug(ev["source"])}-${slug(ev["name"])}`;
    return "world-event";
  }
  if (kind === "clock") {
    return input["advanceMs"] !== undefined
      ? `clock-advance-${slug(input["advanceMs"])}`
      : "clock-at";
  }
  return `ext-${slug(kind)}`;
}

const formatStepNote = (id: T.StepId, note?: string): string =>
  note !== undefined && note.length > 0 ? `[id:${id}] ${note}` : `[id:${id}]`;

const parseMeta = (
  meta: T.StepMeta | undefined,
): { readonly id?: string; readonly note?: string } =>
  typeof meta === "string" ? { note: meta } : (meta ?? {});

function allocateStepId(
  prev: ReadonlySet<string>,
  input: Rec,
  explicitId?: string,
): { readonly id: T.StepId; readonly next: ReadonlySet<string> } {
  const next = new Set(prev);
  if (explicitId !== undefined) {
    const id = stepId(explicitId);
    if (next.has(id)) throw new Error(`Duplicate scenario step id "${id}"`);
    next.add(id);
    return { id, next };
  }
  const base = stepId(defaultStepIdBase(input));
  let candidate: T.StepId = base;
  let n = 2;
  while (next.has(candidate)) {
    candidate = stepId(`${base}-${n}`);
    n += 1;
  }
  next.add(candidate);
  return { id: candidate, next };
}

const ALIAS_KEYS = new Set([
  "case",
  "seat",
  "message",
  "parent",
  "child",
  "case_id",
  "seat_id",
  "parent_case_id",
  "child_case_id",
]);

const rwRef = (v: unknown, map: ReadonlyMap<string, string>): unknown =>
  typeof v === "string" && v.startsWith("$") ? `$${map.get(v.slice(1)) ?? v.slice(1)}` : v;

function rewriteEmbedded(val: unknown, map: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(val)) return val.map((el) => rewriteEmbedded(el, map));
  if (!isRec(val)) return val;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val)) {
    if (k === "$absent" || k === "$contains") {
      out[k] = v;
    } else {
      const nk = k.startsWith("$") ? String(rwRef(k, map)) : k;
      out[nk] = ALIAS_KEYS.has(k)
        ? rwRef(v, map)
        : (k === "visibleCases" || k === "hiddenCases") && Array.isArray(v)
          ? v.map((el) => rwRef(el, map))
          : rewriteEmbedded(v, map);
    }
  }
  return out;
}

function rewriteScopedStep(
  step: T.ScenarioStepV1,
  prefix: string,
  aliasMap: ReadonlyMap<string, string>,
): { readonly step: T.ScenarioStepV1; readonly id: T.StepId } {
  const match = typeof step.note === "string" ? STEP_NOTE_RE.exec(step.note) : null;
  if (match?.[1] === undefined) throw new Error("Scoped step is missing a step id");
  const prefixedId = stepId(`${prefix}/${match[1]}`);
  const input: Rec = Object.fromEntries(
    Object.entries(step.input).map(([k, v]) => [
      k,
      k === "as" && typeof v === "string"
        ? (aliasMap.get(v) ?? v)
        : ALIAS_KEYS.has(k)
          ? rwRef(v, aliasMap)
          : v,
    ]),
  );
  const bind: Readonly<Record<string, Rec>> | undefined = step.bind
    ? Object.fromEntries(
        Object.entries(step.bind).map(([k, v]) => [
          aliasMap.get(k) ?? k,
          Object.fromEntries(
            Object.entries(v).map(([dk, dv]) => [
              dk,
              ALIAS_KEYS.has(dk) ? rwRef(dv, aliasMap) : dv,
            ]),
          ),
        ]),
      )
    : undefined;
  const rewrittenExpect = step.expect ? rewriteEmbedded(step.expect, aliasMap) : undefined;
  const expect = isRec(rewrittenExpect) ? rewrittenExpect : undefined;
  return {
    id: prefixedId,
    step: {
      note: formatStepNote(prefixedId, match[2]),
      input,
      ...(bind !== undefined ? { bind } : {}),
      ...(expect !== undefined ? { expect } : {}),
    },
  };
}

const mkStep = (
  input: Rec,
  expect: Rec | undefined,
  id: T.StepId,
  note: string | undefined,
  bind?: Readonly<Record<string, Rec>>,
): T.ScenarioStepV1 => ({
  note: formatStepNote(id, note),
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
  readonly stepIds: ReadonlySet<string>;
  readonly steps: readonly T.ScenarioStepV1[];
};

const builderStates = new WeakMap<object, BuilderState>();

function createCoreBuilder<
  C extends StrRec,
  S extends StrRec,
  AllowConfig extends boolean,
  M extends StrRec = T.EmptyBindings,
>(
  state: BuilderState,
  wrap: <NC extends StrRec, NS extends StrRec, NM extends StrRec = T.EmptyBindings>(
    next: BuilderState,
  ) => AllowConfig extends true
    ? T.ScenarioBuilder<NC, NS, NM>
    : T.StoryScenarioBuilder<NC, NS, NM>,
): T.ScenarioBuilderBase<C, S, AllowConfig, M> {
  type Out<NC extends StrRec, NS extends StrRec, NM extends StrRec = M> = AllowConfig extends true
    ? T.ScenarioBuilder<NC, NS, NM>
    : T.StoryScenarioBuilder<NC, NS, NM>;
  const push = <NC extends StrRec = C, NS extends StrRec = S, NM extends StrRec = M>(
    input: Rec,
    expect: Rec | undefined,
    meta: T.StepMeta | undefined,
    aliases = state.aliases,
    bind?: Readonly<Record<string, Rec>>,
  ): Out<NC, NS, NM> => {
    const parsed = parseMeta(meta);
    const { id, next: stepIds } = allocateStepId(state.stepIds, input, parsed.id);
    return wrap<NC, NS, NM>({
      ...state,
      aliases,
      stepIds,
      steps: [...state.steps, mkStep(input, expect, id, parsed.note, bind)],
    });
  };
  const emit = (input: Rec, ex: T.StepExpect<C, S, M> | undefined, meta: T.StepMeta | undefined) =>
    push(input, normExpect(ex), meta);

  type BC<B extends T.StepBindMap<C>> = C & T.BoundCasesFrom<B>;
  type BS<B extends T.StepBindMap<C>> = S & T.BoundSeatsFrom<B>;
  type BM<B extends T.StepBindMap<C>> = M & T.BoundMessagesFrom<B>;

  const pushBindStep = (
    input: Rec,
    options?: {
      readonly id?: string;
      readonly note?: string;
      readonly bind?: T.StepBindMap<C>;
      readonly expect?: T.StepExpect<StrRec, StrRec, StrRec>;
    },
  ): Out<StrRec, StrRec, StrRec> => {
    const next = options?.bind
      ? addAliases(state.aliases, Object.keys(options.bind))
      : state.aliases;
    return push<StrRec, StrRec, StrRec>(
      input,
      normExpect(options?.expect),
      {
        ...(options?.id !== undefined ? { id: options.id } : {}),
        ...(options?.note !== undefined ? { note: options.note } : {}),
      },
      next,
      options?.bind ? normBind(options.bind) : undefined,
    );
  };

  function answerImpl(input: T.AnswerInput<C, S, M>): Out<C, S>;
  function answerImpl<const E extends T.StepExpect<C, S, M> = T.StepExpect<C, S, M>>(
    input: T.AnswerInput<C, S, M>,
    options: {
      readonly id?: string;
      readonly note?: string;
      readonly bind?: never;
      readonly expect?: T.ExactStepExpect<C, S, E, M>;
    },
  ): Out<C, S>;
  function answerImpl<
    const B extends T.StepBindMap<C>,
    const E extends T.StepExpect<BC<B>, BS<B>, BM<B>> = T.StepExpect<BC<B>, BS<B>, BM<B>>,
  >(
    input: T.AnswerInput<C, S, M>,
    options: {
      readonly id?: string;
      readonly note?: string;
      readonly bind: T.LiteralBindMap<C, B, S, M>;
      readonly expect?: T.ExactStepExpect<BC<B>, BS<B>, E, BM<B>>;
    },
  ): Out<BC<B>, BS<B>, BM<B>>;
  function answerImpl(
    input: T.AnswerInput<C, S, M>,
    options?: {
      readonly id?: string;
      readonly note?: string;
      readonly bind?: T.StepBindMap<C>;
      readonly expect?: T.StepExpect<StrRec, StrRec, StrRec>;
    },
  ): Out<StrRec, StrRec, StrRec> {
    const wire = omitUndef({
      kind: "answer",
      ...input,
      case: refAlias(input.case),
      seat: refAlias(input.seat),
      message: input.message !== undefined ? refAlias(input.message) : undefined,
    });
    return pushBindStep(wire, options);
  }

  type BindStepOpts = {
    readonly id?: string;
    readonly note?: string;
    readonly bind: T.StepBindMap<C>;
    readonly expect?: T.StepExpect<StrRec, StrRec, StrRec>;
  };
  const isBindOptions = (v: T.StepExpect<C, S, M> | BindStepOpts | undefined): v is BindStepOpts =>
    v !== undefined && "bind" in v;

  function messageImpl<
    const B extends T.StepBindMap<C>,
    const E extends T.StepExpect<BC<B>, BS<B>, BM<B>> = T.StepExpect<BC<B>, BS<B>, BM<B>>,
  >(
    input: T.MessageInput<C, S>,
    options: {
      readonly id?: string;
      readonly note?: string;
      readonly bind: T.LiteralBindMap<C, B, S, M>;
      readonly expect?: T.ExactStepExpect<BC<B>, BS<B>, E, BM<B>>;
    },
  ): Out<BC<B>, BS<B>, BM<B>>;
  function messageImpl<const E extends T.StepExpect<C, S, M> = T.StepExpect<C, S, M>>(
    input: T.MessageInput<C, S>,
    expect?: T.ExactStepExpect<C, S, E, M>,
    meta?: T.StepMeta,
  ): Out<C, S>;
  function messageImpl(
    input: T.MessageInput<C, S>,
    expectOrOpts?: T.StepExpect<C, S, M> | BindStepOpts,
    meta?: T.StepMeta,
  ): Out<StrRec, StrRec, StrRec> {
    const wire = {
      kind: "message",
      ...input,
      case: refAlias(input.case),
      seat: refAlias(input.seat),
    };
    if (isBindOptions(expectOrOpts)) return pushBindStep(wire, expectOrOpts);
    return emit(wire, expectOrOpts, meta);
  }

  function clockImpl<
    const B extends T.StepBindMap<C>,
    const E extends T.StepExpect<BC<B>, BS<B>, BM<B>> = T.StepExpect<BC<B>, BS<B>, BM<B>>,
  >(
    input: T.ClockInput,
    options: {
      readonly id?: string;
      readonly note?: string;
      readonly bind: T.LiteralBindMap<C, B, S, M>;
      readonly expect?: T.ExactStepExpect<BC<B>, BS<B>, E, BM<B>>;
    },
  ): Out<BC<B>, BS<B>, BM<B>>;
  function clockImpl<const E extends T.StepExpect<C, S, M> = T.StepExpect<C, S, M>>(
    input: T.ClockInput,
    expect?: T.ExactStepExpect<C, S, E, M>,
    meta?: T.StepMeta,
  ): Out<C, S>;
  function clockImpl(
    i: T.ClockInput,
    expectOrOpts?: T.StepExpect<C, S, M> | BindStepOpts,
    meta?: T.StepMeta,
  ): Out<StrRec, StrRec, StrRec> {
    const hasAt = "at" in i && i.at !== undefined;
    if (hasAt === ("advanceMs" in i && i.advanceMs !== undefined)) {
      throw new Error("ClockInput requires exactly one of at or advanceMs");
    }
    let wire: Rec;
    if (!hasAt) {
      wire = { kind: "clock", advanceMs: decNonNeg(i.advanceMs) };
    } else {
      if (typeof i.at !== "string" || !isIsoUtcTimestamp(i.at)) {
        throw new SchemaValidationError([
          {
            path: `steps[${state.steps.length}].input.at`,
            message: "invalid UTC ISO-8601 timestamp",
          },
        ]);
      }
      wire = { kind: "clock", at: i.at };
    }
    if (isBindOptions(expectOrOpts)) return pushBindStep(wire, expectOrOpts);
    return emit(wire, expectOrOpts, meta);
  }

  function withScopeImpl<
    const CM extends Readonly<Record<string, keyof C & string>>,
    const SM extends Readonly<Record<string, keyof S & string>>,
    NC extends StrRec,
    NS extends StrRec,
    NM extends StrRec = T.EmptyBindings,
  >(
    prefix: string,
    map: { readonly cases: CM; readonly seats: SM },
    fn: (
      sub: Out<T.ScopeAliasMap<C, CM>, T.ScopeAliasMap<S, SM>, T.EmptyBindings>,
    ) => Out<NC, NS, NM>,
  ): Out<C, S> {
    if (!SCOPE_PREFIX_RE.test(prefix)) {
      throw new Error(`Invalid scope prefix ${JSON.stringify(prefix)}`);
    }
    const aliasMap = new Map<string, string>();
    const localInit = new Set<string>();
    for (const [localAlias, outerAlias] of [
      ...Object.entries(map.cases),
      ...Object.entries(map.seats),
    ]) {
      const localName = declAlias(localAlias);
      const outerName = declAlias(outerAlias);
      if (!state.aliases.has(outerName)) {
        throw new Error(`Unbound outer alias $${outerName} in withScope("${prefix}")`);
      }
      if (localInit.has(localName)) {
        throw new Error(`Duplicate local alias $${localName} in withScope("${prefix}")`);
      }
      localInit.add(localName);
      aliasMap.set(localName, outerName);
    }
    const sub = wrap<T.ScopeAliasMap<C, CM>, T.ScopeAliasMap<S, SM>>({
      ...state,
      aliases: localInit,
      stepIds: new Set<string>(),
      steps: [],
    });
    const result = fn(sub);
    const inner = builderStates.get(result);
    if (inner === undefined) {
      throw new Error("withScope callback must return a builder derived from its argument");
    }
    const nextAliases = new Set(state.aliases);
    for (const localName of inner.aliases) {
      if (localInit.has(localName)) continue;
      const wireName = `${prefix}_${localName}`;
      if (nextAliases.has(wireName)) throw new Error(`Duplicate scenario alias $${wireName}`);
      nextAliases.add(wireName);
      aliasMap.set(localName, wireName);
    }
    const nextStepIds = new Set(state.stepIds);
    const appended: T.ScenarioStepV1[] = [];
    for (const step of inner.steps) {
      const { step: rewritten, id } = rewriteScopedStep(step, prefix, aliasMap);
      if (nextStepIds.has(id)) throw new Error(`Duplicate scenario step id "${id}"`);
      nextStepIds.add(id);
      appended.push(rewritten);
    }
    return wrap<C, S, M>({
      ...state,
      aliases: nextAliases,
      stepIds: nextStepIds,
      steps: [...state.steps, ...appended],
    });
  }

  return {
    world: (world) => wrap<C, S, M>({ ...state, world }),
    open: (a, i, ex, meta) =>
      push(openInput(i, a), normExpect(ex), meta, addAliases(state.aliases, [a])),
    openUnbound: (i, ex, meta) => emit(openInput(i), ex, meta),
    bindSeat: (a, i, ex, meta) =>
      push(
        i.binding === "case"
          ? { kind: "bind-seat", ...i, case: refAlias(i.case), as: declAlias(a) }
          : { kind: "bind-seat", ...i, as: declAlias(a) },
        normExpect(ex),
        meta,
        addAliases(state.aliases, [a]),
      ),
    closeSeat: (seat, ex, meta) => emit({ kind: "close-seat", seat: refAlias(seat) }, ex, meta),
    roleAvailability: (i, ex, meta) => emit({ kind: "role-availability", ...i }, ex, meta),
    answer: answerImpl,
    message: messageImpl,
    read: (i, ex, meta) =>
      emit({ kind: "read", seat: refAlias(i.seat), message: refAlias(i.message) }, ex, meta),
    cancel: (i, ex, meta) =>
      emit({ kind: "cancel", case: refAlias(i.case), reason: i.reason }, ex, meta),
    worldEvent: (event, ex, meta) => emit({ kind: "world-event", event }, ex, meta),
    clock: clockImpl,
    extension: (i, ex, meta) => emit(i, ex, meta),
    withScope: withScopeImpl,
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

function createBuilder<C extends StrRec, S extends StrRec, M extends StrRec = T.EmptyBindings>(
  state: BuilderState,
): T.ScenarioBuilder<C, S, M> {
  const b: T.ScenarioBuilder<C, S, M> = {
    ...createCoreBuilder<C, S, true, M>(state, createBuilder),
    config: (config) => createBuilder<C, S, M>({ ...state, config: checkCfg(config) }),
  };
  builderStates.set(b, state);
  return b;
}

function createStoryBuilder<C extends StrRec, S extends StrRec, M extends StrRec = T.EmptyBindings>(
  state: BuilderState,
): T.StoryScenarioBuilder<C, S, M> {
  const b = createCoreBuilder<C, S, false, M>(state, createStoryBuilder);
  builderStates.set(b, state);
  return b;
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
  return createBuilder({
    ...init,
    aliases: new Set<string>(),
    stepIds: new Set<string>(),
    steps: [],
  });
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
    stepIds: new Set<string>(),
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
  const spec =
    origin.judgments === undefined && origin.seatLabels === undefined
      ? compiledSpecForConfig(config).spec
      : guildInstallation(config, {
          ...(origin.judgments !== undefined ? { judgments: origin.judgments } : {}),
          ...(origin.seatLabels !== undefined ? { seatLabels: origin.seatLabels } : {}),
        }).spec;
  return createStoryBuilder({ ...base, spec });
}
