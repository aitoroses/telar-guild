import * as Schema from "effect/Schema";
import { PersonText } from "../../messages/index.ts";
import * as B from "./builder.ts";
import { COMPARE_CHECKS, COMPARE_NUMBER_CHECK, COMPARE_SCHEMAS } from "./compare.ts";
import { lowerEffectSchema } from "./lower-schema.ts";
import { judgmentOverride } from "./override.ts";
import { ladder, policyEvaluation, policySeats, rungLabel, type Policy } from "./policy.ts";
import {
  judgmentAnswerSchema,
  type JudgmentSchemaOptions,
  type Question,
  type QuestionId,
  type QuestionVersion,
} from "./question.ts";
import type * as T from "./types.ts";

type Rec<V> = Readonly<Record<string, V>>;
type NonEmpty<V> = readonly [V, ...V[]];

export interface JudgmentProtocol {
  readonly checks: Rec<T.CheckDecl>;
  readonly protocols: Rec<T.ProtocolDecl>;
  readonly roles: Rec<{ readonly seatLabels: T.SeatLabelsDecl }>;
  readonly schemas: Rec<T.TypeSchema>;
}

export interface JudgmentKind {
  readonly answer: Schema.Top;
  readonly outcomes: NonEmpty<string>;
  readonly record: readonly string[];
}

export interface JudgmentGeneratorInput {
  readonly question: QuestionId;
  readonly questionVersion: QuestionVersion;
  readonly input: Schema.Top;
  readonly rationale: Schema.Top;
  readonly kind: JudgmentKind;
  readonly rungs: NonEmpty<{ readonly role: string; readonly label: string }>;
  readonly policy: {
    readonly evaluator: T.EvaluatorId;
    readonly params: T.JsonValue;
    readonly paramsSchema: Schema.Top;
  };
  readonly outcomeEffects?: Partial<Rec<readonly T.EffectDecl[]>>;
  readonly refs?: ReadonlyMap<Schema.Top, T.SchemaName>;
}

export class JudgmentGeneratorError extends Error {
  override readonly name: string = "JudgmentGeneratorError";
}

const THEN = "then" as const;
const NE = B.stringSchema({ nonEmpty: true });
const RUNG_INDEX = B.numberSchema({ integer: true, min: B.finiteNumber(0) });
const field = (schema: T.TypeSchema): T.StructFieldDecl => ({ schema });
const optional = (schema: T.TypeSchema): T.StructFieldDecl => ({ schema, optional: true });

const set = (targetField: string, value: T.ArgValue): T.EffectDecl => ({
  kind: "record-data",
  mode: "set",
  targetField,
  value,
});
const asking = (k: number) => B.stateName(`asking-${k}`);
const deciding = (k: number) => B.stateName(`deciding-${k}`);
const settled = (o: string) => B.stateName(`settled-${o}`);

function structFields(schema: T.TypeSchema, what: string): Rec<T.StructFieldDecl> {
  if (schema.kind !== "struct") throw new JudgmentGeneratorError(`${what} must be a struct`);
  return schema.fields;
}

export function generateJudgment(i: JudgmentGeneratorInput): JudgmentProtocol {
  const q = i.question;
  const n = i.rungs.length;
  const name = (suffix: string) => B.schemaName(`${q}-${suffix}`);
  const policyCheck = B.checkId(`${q}.policy`);
  const lowerOpts = i.refs !== undefined ? { refs: i.refs } : undefined;
  const answerFields = structFields(lowerEffectSchema(i.kind.answer, lowerOpts), `${q}-answer`);
  const recordFields: Record<string, T.StructFieldDecl> = {
    question: field(NE),
    questionVersion: field(NE),
    inputHash: field(NE),
    seat: field(NE),
    rung: field(RUNG_INDEX),
  };
  for (const key of ["cost", ...i.kind.record]) {
    const decl = answerFields[key];
    if (decl === undefined || decl.optional === true) {
      throw new JudgmentGeneratorError(`${q}: record field ${key} is not a required answer field`);
    }
    recordFields[key] = decl;
  }
  const inputRef = i.refs?.get(i.input);
  const input =
    inputRef !== undefined ? B.refSchema(inputRef) : lowerEffectSchema(i.input, lowerOpts);
  const outcome = B.enumSchema(i.kind.outcomes);
  const answers = B.arraySchema(B.refSchema(name("record")));
  const openFields = {
    question: field(B.literalSchema(q)),
    questionVersion: field(B.literalSchema(i.questionVersion)),
    outcomes: field(B.arraySchema(outcome, { nonEmpty: true })),
    input: field(input),
    subject: optional(NE),
  };
  const schemas: Rec<T.TypeSchema> = {
    [name("answer")]: B.structSchema(answerFields),
    [name("data")]: B.structSchema({
      ...openFields,
      answers: field(answers),
      inputHash: field(NE),
      lastRationale: optional(lowerEffectSchema(i.rationale)),
      settled: optional(outcome),
      settledRungIndex: optional(RUNG_INDEX),
    }),
    [name("open")]: B.structSchema(openFields),
    [name("policy-args")]: B.structSchema({
      answers: field(answers),
      expect: field(
        B.unionSchema("kind", {
          continue: B.structSchema({}),
          settle: B.structSchema({ outcome: field(outcome) }),
        }),
      ),
      params: field(lowerEffectSchema(i.policy.paramsSchema)),
      rung: field(RUNG_INDEX),
      rungCount: field(B.numberSchema({ integer: true, min: B.finiteNumber(1) })),
    }),
    [name("record")]: B.structSchema(recordFields),
  };
  const policyNeed = (k: number, expect: T.JsonValue): T.NeedDecl =>
    B.checkNeed(policyCheck, {
      answers: B.fieldArg("answers"),
      expect: B.literalArg(expect),
      params: B.literalArg(i.policy.params),
      rung: B.literalArg(k),
      rungCount: B.literalArg(n),
    });
  const steps: T.StepDecl[] = [];
  const roles: Record<string, string[]> = {};
  i.rungs.forEach((rung, k) => {
    (roles[rung.role] ??= []).push(rung.label);
    const valueMap: Record<string, T.ArgValue> = {
      question: B.fieldArg("question"),
      questionVersion: B.fieldArg("questionVersion"),
      inputHash: B.fieldArg("inputHash"),
      seat: B.seatArg("id"),
      rung: B.literalArg(k),
    };
    for (const key of ["cost", ...i.kind.record]) valueMap[key] = B.answerArg(key);
    steps.push(
      B.stepDecl({
        name: B.stepName(`answer-${k}`),
        from: asking(k),
        to: deciding(k),
        needs: [
          B.answerNeed([B.roleName(rung.role)], name("answer"), undefined, {
            key: "rung",
            values: [rung.label],
          }),
        ],
        [THEN]: [
          { kind: "record-data", mode: "append", targetField: "answers", valueMap },
          set("lastRationale", B.answerArg("rationale")),
        ],
      }),
    );
    for (const o of i.kind.outcomes) {
      steps.push(
        B.stepDecl({
          name: B.stepName(`settle-${k}-${o}`),
          from: deciding(k),
          to: settled(o),
          needs: [policyNeed(k, { kind: "settle", outcome: o })],
          [THEN]: [
            set("settled", B.literalArg(o)),
            set("settledRungIndex", B.literalArg(k)),
            ...(i.outcomeEffects?.[o] ?? []),
          ],
        }),
      );
    }
    if (k < n - 1) {
      steps.push(
        B.stepDecl({
          name: B.stepName(`continue-${k}`),
          from: deciding(k),
          to: asking(k + 1),
          needs: [policyNeed(k, { kind: "continue" })],
        }),
      );
    }
  });
  const [first, ...rest] = steps;
  if (first === undefined) throw new JudgmentGeneratorError(`${q}: no rungs`);
  const states = i.rungs.flatMap((_, k) => [asking(k), deciding(k)]);
  const finals = i.kind.outcomes.map(settled);
  const [s0, s1] = states;
  const [f0, ...fRest] = finals;
  if (s0 === undefined || s1 === undefined || f0 === undefined) {
    throw new JudgmentGeneratorError(`${q}: empty state set`);
  }
  return {
    checks: { [policyCheck]: B.checkDecl(name("policy-args"), i.policy.evaluator) },
    protocols: {
      [q]: B.protocolDecl({
        states: [s0, s1, ...states.slice(2), ...finals],
        start: s0,
        final: [f0, ...fRest],
        data: name("data"),
        openData: name("open"),
        engineManagedFields: {
          answers: { allowFromParentEffect: false, default: [] },
          inputHash: { allowFromParentEffect: false, digestOf: "input" },
        },
        steps: [first, ...rest],
      }),
    },
    roles: Object.fromEntries(
      Object.entries(roles).map(([role, labels]) => {
        const [l0, ...lRest] = labels;
        if (l0 === undefined) throw new JudgmentGeneratorError(`${q}: role ${role} has no label`);
        return [role, { seatLabels: { rung: [l0, ...lRest] } }];
      }),
    ),
    schemas,
  };
}

export function judgmentProtocol<O extends string, I, R extends string>(
  q: Question<O, I>,
  policy: Policy<R>,
  options?: JudgmentSchemaOptions,
): JudgmentProtocol {
  const evaluation = policyEvaluation(policy);
  const [r0, ...rRest] = policySeats(policy);
  if (r0 === undefined) throw new JudgmentGeneratorError(`${q.id}: no rungs`);
  const judgment = generateJudgment({
    question: q.id,
    questionVersion: q.version,
    input: q.input,
    rationale: options?.rationale ?? PersonText,
    kind: {
      answer: judgmentAnswerSchema(q, options),
      outcomes: [q.options[0].id, ...q.options.slice(1).map((o) => o.id)],
      record: ["option", "probability"],
    },
    rungs: [r0, ...rRest],
    policy: evaluation,
    ...(q.onSettle !== undefined ? { outcomeEffects: q.onSettle } : {}),
    ...(options?.refs !== undefined ? { refs: options.refs } : {}),
  });
  const override = judgmentOverride(q, policy, options);
  if (override === undefined) return judgment;
  return {
    checks: mergeNew("check", judgment.checks, override.checks),
    protocols: mergeNew("protocol", judgment.protocols, override.protocols),
    roles: judgment.roles,
    schemas: mergeNew("schema", judgment.schemas, override.schemas),
  };
}

export interface JudgmentOpenData {
  readonly question: QuestionId;
  readonly questionVersion: QuestionVersion;
  readonly outcomes: readonly string[];
  readonly input: unknown;
  readonly subject?: string;
}

export const DEFAULT_JUDGMENT_LADDER: Policy = ladder(
  [
    { role: "reviewer", label: rungLabel("cheap"), threshold: 0.9 },
    { role: "architect", label: rungLabel("strong"), threshold: 0.8 },
  ],
  { role: "user", label: rungLabel("user") },
);

export function judgmentOpenDataMap<O extends string, I>(
  q: Question<O, I>,
  input: T.ArgValue,
  subject?: T.ArgValue,
): Rec<T.ArgValue> {
  return {
    question: B.literalArg(q.id),
    questionVersion: B.literalArg(q.version),
    outcomes: B.literalArg(q.options.map((o) => o.id)),
    input,
    ...(subject !== undefined ? { subject } : {}),
  };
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

function mergeNew<V>(what: string, base: Rec<V>, extra: Rec<V>): Rec<V> {
  for (const key of Object.keys(extra)) {
    if (Object.hasOwn(base, key)) throw new JudgmentGeneratorError(`${what} ${key} is taken`);
  }
  return { ...base, ...extra };
}

function usesCompareNumber(judgment: JudgmentProtocol): boolean {
  return Object.values(judgment.protocols).some((p) =>
    p.steps.some((s) =>
      s.needs.some((n) => n.kind === "check" && n.check === COMPARE_NUMBER_CHECK),
    ),
  );
}

function installJudgment(spec: B.SpecInput, judgment: JudgmentProtocol): B.SpecInput {
  const roles: Record<string, T.RoleDecl> = { ...spec.roles };
  for (const [role, { seatLabels }] of Object.entries(judgment.roles)) {
    const decl = roles[role];
    if (decl === undefined) throw new JudgmentGeneratorError(`role ${role} is not declared`);
    const merged: Record<string, NonEmpty<string>> = { ...decl.seatLabels };
    for (const [key, values] of Object.entries(seatLabels)) {
      const [v0, ...vRest] = [...new Set([...(merged[key] ?? []), ...values])];
      if (v0 !== undefined) merged[key] = [v0, ...vRest];
    }
    roles[role] = { ...decl, seatLabels: merged };
  }
  const needCompare = usesCompareNumber(judgment);
  const baseChecks = spec.checks ?? {};
  const compareCheck = COMPARE_CHECKS[COMPARE_NUMBER_CHECK];
  const compareSchema = COMPARE_SCHEMAS["compare-number-args"];
  const checks = mergeNew(
    "check",
    needCompare && !Object.hasOwn(baseChecks, COMPARE_NUMBER_CHECK) && compareCheck !== undefined
      ? { ...baseChecks, [COMPARE_NUMBER_CHECK]: compareCheck }
      : baseChecks,
    judgment.checks,
  );
  const schemas = mergeNew(
    "schema",
    needCompare &&
      !Object.hasOwn(spec.schemas, "compare-number-args") &&
      compareSchema !== undefined
      ? { ...spec.schemas, "compare-number-args": compareSchema }
      : spec.schemas,
    judgment.schemas,
  );
  return {
    ...spec,
    roles,
    checks,
    protocols: mergeNew("protocol", spec.protocols, judgment.protocols),
    schemas,
  };
}

export const installJudgments = (
  spec: B.SpecInput,
  judgments: readonly JudgmentProtocol[],
): T.TelarSpecV1 => B.defineSpec(judgments.reduce(installJudgment, spec));
