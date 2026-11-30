import * as Schema from "effect/Schema";
import { compile, defineClass, installation, type TelarSpecV1 as WireSpec } from "telar/spec";
import { engineeringText, judgmentOverrideProtocol, stdCompareChecks } from "telar/std";
import { EngineeringText } from "../../messages/index.ts";
import { generateJudgment, rungRoles, toRung } from "./judgment.ts";
import { JudgmentGeneratorError, type JudgmentProtocol } from "./judgment-types.ts";
import { lowerEffectSchema, wireType } from "./lower-schema.ts";
import { policyEvaluation, policySeats, type Policy } from "./policy.ts";
import {
  judgmentAnswerSchema,
  type JudgmentSchemaOptions,
  type Question,
  type QuestionId,
  type QuestionVersion,
} from "./question.ts";

type Rec<V> = Readonly<Record<string, V>>;
type NonEmpty<V> = readonly [V, ...V[]];

const compareNumber = stdCompareChecks("guild").number;

export interface JudgmentOpenData {
  readonly question: QuestionId;
  readonly questionVersion: QuestionVersion;
  readonly outcomes: readonly string[];
  readonly input: unknown;
  readonly subject?: string;
}

export function judgmentOpenData<O extends string, I>(
  q: Question<O, I>,
  input: NoInfer<I>,
  subject?: string,
): JudgmentOpenData {
  return {
    question: q.id,
    questionVersion: q.version,
    outcomes: q.options.map((o) => o.id),
    input: Schema.encodeSync(Schema.toType(q.input))(input),
    ...(subject !== undefined ? { subject } : {}),
  };
}

export function mergeNew<V>(what: string, base: Rec<V>, extra: Rec<V>): Rec<V> {
  for (const key of Object.keys(extra)) {
    if (Object.hasOwn(base, key)) throw new JudgmentGeneratorError(`${what} ${key} is taken`);
  }
  return { ...base, ...extra };
}

function installJudgment(spec: WireSpec, judgment: JudgmentProtocol): WireSpec {
  const roles: Record<string, WireSpec["roles"][string]> = { ...spec.roles };
  for (const [roleName, { seatLabels }] of Object.entries(judgment.roles)) {
    const decl = roles[roleName];
    if (decl === undefined) throw new JudgmentGeneratorError(`role ${roleName} is not declared`);
    const merged: Record<string, NonEmpty<string>> = { ...decl.seatLabels };
    for (const [key, values] of Object.entries(seatLabels)) {
      const [v0, ...vRest] = [...new Set([...(merged[key] ?? []), ...values])];
      if (v0 !== undefined) merged[key] = [v0, ...vRest];
    }
    roles[roleName] = { ...decl, seatLabels: merged };
  }
  return {
    ...spec,
    roles,
    checks: mergeNew("check", spec.checks, judgment.checks),
    protocols: mergeNew("protocol", spec.protocols, judgment.protocols),
    schemas: mergeNew("schema", spec.schemas, judgment.schemas),
  };
}

export const installJudgments = (
  spec: WireSpec,
  judgments: readonly JudgmentProtocol[],
): WireSpec => judgments.reduce(installJudgment, spec);

function compileOverride<O extends string, I>(
  q: Question<O, I>,
  rungs: NonEmpty<{ readonly role: string; readonly label: string }>,
  options?: Pick<JudgmentSchemaOptions, "rationale">,
): Pick<JudgmentProtocol, "protocols" | "schemas"> | undefined {
  const [first, ...rest] = rungs;
  const rationale =
    options?.rationale !== undefined
      ? wireType<string>(
          lowerEffectSchema(
            options.rationale.annotate({ description: "Why this option replaces the settled one" }),
          ),
        )
      : engineeringText(2000, "Why this option replaces the settled one");
  const override = judgmentOverrideProtocol({
    question: q.id,
    outcomes: [q.options[0].id, ...q.options.slice(1).map((o) => o.id)],
    rungs: [toRung(first), ...rest.map(toRung)],
    rationale,
    compareNumberCheck: compareNumber,
  });
  if (override === undefined) return undefined;
  const roles = rungRoles(rungs);
  const governedBy = defineClass("ops", { authorized: [roles[0]] });
  const { protocols, schemas } = compile(
    installation({
      name: `${q.id}-override-fragment`,
      governedBy,
      roles,
      classes: [governedBy],
      root: override,
      protocols: [override],
      roster: { seating: {}, caps: {} },
    }),
  );
  const { "compare-number-args": _compare, ...localSchemas } = schemas;
  return { protocols, schemas: localSchemas };
}

export function judgmentProtocol<O extends string, I, R extends string>(
  q: Question<O, I>,
  policy: Policy<R>,
  options?: JudgmentSchemaOptions,
): JudgmentProtocol {
  const [first, ...rest] = policySeats(policy);
  if (first === undefined) throw new JudgmentGeneratorError(`${q.id}: no rungs`);
  const rungs: NonEmpty<{ readonly role: R; readonly label: string }> = [first, ...rest];
  const judgment = generateJudgment({
    question: q.id,
    questionVersion: q.version,
    input: q.input,
    rationale: options?.rationale ?? EngineeringText,
    kind: {
      answer: judgmentAnswerSchema(q, options),
      outcomes: [q.options[0].id, ...q.options.slice(1).map((o) => o.id)],
      record: ["option", "probability"],
    },
    rungs,
    policy: policyEvaluation(policy),
    ...(q.onSettle !== undefined ? { outcomeEffects: q.onSettle } : {}),
    ...(options?.refs !== undefined ? { refs: options.refs } : {}),
  });
  const override = compileOverride(q, rungs, options);
  if (override === undefined) return judgment;
  return {
    ...judgment,
    protocols: mergeNew("protocol", judgment.protocols, override.protocols),
    schemas: mergeNew("schema", judgment.schemas, override.schemas),
  };
}
