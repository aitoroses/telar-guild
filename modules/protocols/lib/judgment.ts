import type * as Schema from "effect/Schema";
import {
  answer,
  check,
  contract,
  engine,
  fields,
  append,
  fromAnswer,
  literal,
  protocol,
  role,
  seat,
  set,
  step,
  t,
  type AnyFieldSchemaEntry,
  type TypeDef,
  type AnyArgRef,
} from "telar/spec";
import {
  JudgmentGeneratorError,
  type JudgmentGeneratorInput,
  type JudgmentProtocol,
} from "./judgment-types.ts";
import { effectType, lowerEffectSchema } from "./lower-schema.ts";
import { compileProtocolFragment, withoutStoragePolicies } from "./telar-spec-fragment.ts";
import type * as T from "./types.ts";

export const JUDGMENT_INPUT_FIELD = "input";
const asking = (k: number) => `asking-${k}`;
const deciding = (k: number) => `deciding-${k}`;
const settled = (o: string) => `settled-${o}`;

export function generateJudgment(i: JudgmentGeneratorInput): JudgmentProtocol {
  const { question, rungs } = i;
  const [firstRung] = rungs;
  const [firstOutcome, ...outcomes] = i.kind.outcomes;
  const { data, policy, shape, recorded } = judgmentFields(i);
  const labels: Record<string, [string, ...string[]]> = {};
  const steps = rungs.flatMap((rung, k) => {
    const reader = role(rung.role, { view: "all", seatLabels: { rung: [rung.label] } });
    const previous = labels[rung.role];
    if (previous === undefined) labels[rung.role] = [rung.label];
    else previous.push(rung.label);
    const evidence = (expect: T.JsonValue) =>
      policy({
        answers: data.answers,
        expect: literal(expect),
        params: literal(i.policy.params),
        rung: k,
        rungCount: rungs.length,
      });

    return [
      step(`answer-${k}`, {
        from: asking(k),
        to: deciding(k),
        needs: [answer(reader, shape, { seatLabel: { key: "rung", values: [rung.label] } })],
        then: [
          append(data.answers, {
            question: data.question,
            questionVersion: data.questionVersion,
            inputHash: data.inputHash,
            seat: seat.id,
            rung: k,
            ...Object.fromEntries<AnyArgRef>(recorded.map((key) => [key, fromAnswer(key)])),
          }),
          set(data.lastRationale, fromAnswer("rationale")),
        ],
      }),
      ...i.kind.outcomes.map((option) =>
        step(`settle-${k}-${option}`, {
          from: deciding(k),
          to: settled(option),
          needs: [evidence({ kind: "settle", outcome: option })],
          then: [set(data.settled, option), set(data.settledRungIndex, k)],
        }),
      ),
      ...(k + 1 === rungs.length
        ? []
        : [
            step(`continue-${k}`, {
              from: deciding(k),
              to: asking(k + 1),
              needs: [evidence({ kind: "continue" })],
            }),
          ]),
    ];
  });
  const [first, ...rest] = steps;
  if (first === undefined) throw new JudgmentGeneratorError(`${question}: no rungs`);
  const final = [settled(firstOutcome), ...outcomes.map(settled)] as const;
  const judgment = protocol(question, {
    states: [
      asking(0),
      deciding(0),
      ...rungs.slice(1).flatMap((_, k) => [asking(k + 1), deciding(k + 1)]),
      ...final,
    ],
    start: asking(0),
    final,
    data,
    openDataName: `${question}-open`,
    steps: [first, ...rest],
  });
  const compiled = compileProtocolFragment(judgment, [
    firstRung.role,
    ...Object.keys(labels).filter((name) => name !== firstRung.role),
  ]);
  const decl = compiled.protocols[question];
  if (decl === undefined)
    throw new JudgmentGeneratorError(`${question}: missing compiled protocol`);
  const extras = new Map(i.kind.outcomes.map((o) => [settled(o), i.outcomeEffects?.[o]]));
  // Legacy question extensions are already wire effects and keep their question version.
  const extend = (s: T.StepDecl): T.StepDecl => {
    const effects = extras.get(s.to);
    return effects === undefined ? s : { ...s, then: [...s.then, ...effects] };
  };
  const [initial, ...following] = decl.steps;
  return {
    ...compiled,
    protocols: {
      [question]: {
        ...withoutStoragePolicies(decl, [data.lastRationale, data.settled, data.settledRungIndex]),
        steps: [extend(initial), ...following.map(extend)],
      },
    },
    roles: Object.fromEntries(
      Object.entries(labels).map(([name, rung]) => [name, { seatLabels: { rung } }]),
    ),
  };
}

const nonEmpty = t.string({ nonEmpty: true });
export const rungIndex: TypeDef<number> = t.int({ min: 0 });

function judgmentFields(i: JudgmentGeneratorInput) {
  const q = i.question;
  const options = i.refs === undefined ? undefined : { refs: i.refs };
  const answerShape = lowerEffectSchema(i.kind.answer, options);
  if (answerShape.kind !== "struct") {
    throw new JudgmentGeneratorError(`${q}-answer must be a struct`);
  }
  const record: Record<string, AnyFieldSchemaEntry> = {};
  const recorded = ["cost", ...i.kind.record];
  for (const key of recorded) {
    const decl = answerShape.fields[key];
    if (decl === undefined || decl.optional === true) {
      throw new JudgmentGeneratorError(`${q}: record field ${key} is not a required answer field`);
    }
    record[key] = { kind: "type", node: { tag: "primitive", wire: decl.schema } };
  }
  const row = contract(`${q}-record`, {
    ...record,
    question: nonEmpty,
    questionVersion: nonEmpty,
    inputHash: nonEmpty,
    seat: nonEmpty,
    rung: rungIndex,
  });
  const outcome = t.enum(i.kind.outcomes);
  const inputRef = i.refs?.get(i.input);
  const answers = t.array(row);
  const data = fields({
    question: t.literal(q),
    questionVersion: t.literal(i.questionVersion),
    outcomes: t.array(outcome, { nonEmpty: true }),
    input: inputRef === undefined ? effectType(i.input, options) : t.ref(inputRef),
    subject: t.optional(nonEmpty),
    answers: engine(answers, { default: [] }),
    inputHash: engine.digestOf(nonEmpty, "input", { allowFromParentEffect: false }),
    lastRationale: stored(i.rationale),
    settled: engine(t.optional(outcome), { allowFromParentEffect: true }),
    settledRungIndex: engine(t.optional(rungIndex), { allowFromParentEffect: true }),
  });
  const policy = check(`${q}.policy`, {
    input: contract(`${q}-policy-args`, {
      answers,
      expect: t.union({ continue: {}, settle: { outcome } }, { tag: "kind" }),
      params: effectType(i.policy.paramsSchema),
      rung: rungIndex,
      rungCount: t.int({ min: 1 }),
    }),
    evaluator: i.policy.evaluator,
  });
  const shape = contract(`${q}-answer`, {
    kind: "type",
    node: { tag: "primitive", wire: { kind: "struct", fields: answerShape.fields } },
  });
  return { data, policy, shape, recorded };
}

function stored<S extends Schema.Top>(schema: S) {
  return engine(t.optional(effectType(schema)), { allowFromParentEffect: true });
}
