import {
  role,
  t,
  type AnyFieldSchemaEntry,
  type AnyRole,
  type NonEmpty,
  type StepDecl,
} from "telar/spec";
import { customKind, judgmentProtocol as stdJudgmentProtocol, withRungLabels } from "telar/std";
import {
  JudgmentGeneratorError,
  type JudgmentGeneratorInput,
  type JudgmentProtocol,
} from "./judgment-types.ts";
import { effectType, lowerEffectSchema, wireType } from "./lower-schema.ts";
import { guildRoles } from "./roles.ts";
import { compileProtocolFragment } from "./telar-spec-fragment.ts";
import type * as T from "./types.ts";

export const JUDGMENT_INPUT_FIELD = "input";

const guildRoleByName = new Map(guildRoles.map((r) => [r.name, r]));
const resolveRole = (name: string): AnyRole =>
  guildRoleByName.get(name) ?? role(name, { view: "all" });

export const toRung = (r: {
  readonly role: string;
  readonly label: string;
}): { readonly role: AnyRole; readonly label: string } => ({
  role: resolveRole(r.role),
  label: r.label,
});

export function rungRoles(
  rungs: NonEmpty<{ readonly role: string; readonly label: string }>,
): readonly [AnyRole, ...AnyRole[]] {
  const byRole = new Map<string, [string, ...string[]]>();
  for (const r of rungs) {
    const existing = byRole.get(r.role);
    if (existing === undefined) byRole.set(r.role, [r.label]);
    else existing.push(r.label);
  }
  const built = [...byRole].map(([name, labels]) => withRungLabels(resolveRole(name), labels));
  const [first, ...rest] = built;
  if (first === undefined) throw new JudgmentGeneratorError("judgment requires at least one rung");
  return [first, ...rest];
}

export function generateJudgment(i: JudgmentGeneratorInput): JudgmentProtocol {
  const q = i.question;
  const options = i.refs === undefined ? undefined : { refs: i.refs };
  const answerShape = lowerEffectSchema(i.kind.answer, options);
  if (answerShape.kind !== "struct") {
    throw new JudgmentGeneratorError(`${q}-answer must be a struct`);
  }
  for (const key of ["cost", ...i.kind.record]) {
    const decl = answerShape.fields[key];
    if (decl === undefined || decl.optional === true) {
      throw new JudgmentGeneratorError(`${q}: record field ${key} is not a required answer field`);
    }
  }
  const kindFields: Record<string, AnyFieldSchemaEntry> = {};
  for (const [key, decl] of Object.entries(answerShape.fields)) {
    if (key === "cost" || key === "rationale") continue;
    kindFields[key] =
      decl.optional === true ? t.optional(wireType(decl.schema)) : wireType(decl.schema);
  }
  const inputRef = i.refs?.get(i.input);
  const [firstRung, ...restRungs] = i.rungs;
  const bundle = stdJudgmentProtocol({
    question: q,
    questionVersion: i.questionVersion,
    input: inputRef === undefined ? effectType(i.input, options) : t.ref(inputRef),
    rationale: wireType<string>(lowerEffectSchema(i.rationale, options)),
    kind: customKind({
      fields: kindFields,
      outcomes: i.kind.outcomes,
      record: i.kind.record,
    }),
    rungs: [toRung(firstRung), ...restRungs.map(toRung)],
    policy: {
      evaluator: i.policy.evaluator,
      params: i.policy.params,
      paramsSchema: effectType(i.policy.paramsSchema),
    },
  });
  const compiled = compileProtocolFragment(bundle.protocol, rungRoles(i.rungs));
  const decl = compiled.protocols[q];
  if (decl === undefined) throw new JudgmentGeneratorError(`${q}: missing compiled protocol`);
  const recordSchema = compiled.schemas[`${q}-record`];
  const costField = answerShape.fields["cost"];
  const schemas: Record<string, T.TypeSchema> = {
    ...compiled.schemas,
    [`${q}-answer`]: { kind: "struct", fields: answerShape.fields },
    ...(recordSchema?.kind === "struct" && costField !== undefined
      ? {
          [`${q}-record`]: { ...recordSchema, fields: { ...recordSchema.fields, cost: costField } },
        }
      : {}),
  };
  const extras = new Map(i.kind.outcomes.map((o) => [`settled-${o}`, i.outcomeEffects?.[o]]));
  // Legacy question extensions are wire effects (conversation.ts clarity onSettle).
  const extend = (s: StepDecl): StepDecl => {
    const effects = extras.get(s.to);
    return effects === undefined ? s : { ...s, then: [...s.then, ...effects] };
  };
  const [initial, ...following] = decl.steps;
  return {
    checks: compiled.checks,
    protocols: { [q]: { ...decl, steps: [extend(initial), ...following.map(extend)] } },
    roles: Object.fromEntries(
      Object.entries(bundle.rungLabels).map(([name, rung]) => [name, { seatLabels: { rung } }]),
    ),
    schemas,
  };
}
