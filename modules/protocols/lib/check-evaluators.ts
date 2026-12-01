import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  EvaluatorError,
  defineEvaluator,
  t,
  type AnyTypeDef,
  type Evaluator,
  type NonEmpty,
} from "telar/spec";
import {
  customKind,
  engineeringText,
  judgmentProtocol,
  type JudgmentPolicyDef,
  type JudgmentProtocolBundle,
  type JudgmentRung,
  type LadderRung,
} from "telar/std";

export const SCORE_OUTCOMES: readonly ["agreed", "decided"] = ["agreed", "decided"];

const Probability: Schema.Finite = Schema.Finite.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  Schema.check(Schema.isLessThanOrEqualTo(1)),
);
const RungIndex: Schema.Int = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const NE = Schema.NonEmptyString;

export const MajorityParamsSchema: Schema.Struct<{
  readonly quorum: Schema.Int;
  readonly thresholds: Schema.$Array<Schema.Finite>;
}> = Schema.Struct({
  quorum: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  thresholds: Schema.Array(Probability),
});

export const ScoreParamsSchema: Schema.Struct<{ readonly spread: Schema.Int }> = Schema.Struct({
  spread: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
});

export const PolicyExpectSchema: Schema.Union<
  readonly [
    Schema.Struct<{ readonly kind: Schema.Literal<"continue"> }>,
    Schema.Struct<{ readonly kind: Schema.Literal<"settle">; readonly outcome: Schema.String }>,
  ]
> = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("continue") }),
  Schema.Struct({ kind: Schema.Literal("settle"), outcome: Schema.String }),
]);
export type PolicyDecision = typeof PolicyExpectSchema.Type;

export type AnswerRecordFields = {
  readonly question: Schema.NonEmptyString;
  readonly questionVersion: Schema.NonEmptyString;
  readonly inputHash: Schema.NonEmptyString;
  readonly seat: Schema.NonEmptyString;
  readonly rung: Schema.Int;
  readonly cost: Schema.Finite;
};

const answerRecordFields: AnswerRecordFields = {
  question: NE,
  questionVersion: NE,
  inputHash: NE,
  seat: NE,
  rung: RungIndex,
  cost: Schema.Finite,
};

export const MajorityCheckArgsSchema: Schema.Struct<{
  readonly answers: Schema.$Array<
    Schema.Struct<
      AnswerRecordFields & {
        readonly option: Schema.String;
        readonly probability: Schema.Finite;
      }
    >
  >;
  readonly params: typeof MajorityParamsSchema;
  readonly rung: Schema.Int;
  readonly rungCount: Schema.Int;
  readonly expect: typeof PolicyExpectSchema;
}> = Schema.Struct({
  answers: Schema.Array(
    Schema.Struct({ ...answerRecordFields, option: Schema.String, probability: Schema.Finite }),
  ),
  params: MajorityParamsSchema,
  rung: RungIndex,
  rungCount: RungIndex,
  expect: PolicyExpectSchema,
});

export const ScoreCheckArgsSchema: Schema.Struct<{
  readonly answers: Schema.$Array<
    Schema.Struct<AnswerRecordFields & { readonly score: Schema.Int }>
  >;
  readonly params: typeof ScoreParamsSchema;
  readonly rung: Schema.Int;
  readonly rungCount: Schema.Int;
  readonly expect: typeof PolicyExpectSchema;
}> = Schema.Struct({
  answers: Schema.Array(Schema.Struct({ ...answerRecordFields, score: Schema.Int })),
  params: ScoreParamsSchema,
  rung: Schema.Int,
  rungCount: Schema.Int,
  expect: PolicyExpectSchema,
});

export function majorityDecision(args: typeof MajorityCheckArgsSchema.Type): PolicyDecision {
  const latest = args.answers.at(-1);
  if (latest === undefined) return { kind: "continue" };
  if (args.rung >= args.rungCount - 1) return { kind: "settle", outcome: latest.option };
  const votes = new Map<string, number>();
  for (const a of args.answers) {
    const threshold = args.params.thresholds[a.rung];
    if (threshold !== undefined && a.probability >= threshold) {
      votes.set(a.option, (votes.get(a.option) ?? 0) + 1);
    }
  }
  for (const [outcome, count] of votes) {
    if (count >= args.params.quorum) return { kind: "settle", outcome };
  }
  return { kind: "continue" };
}

export function scoreDecision(args: typeof ScoreCheckArgsSchema.Type): PolicyDecision {
  if (args.rung >= args.rungCount - 1) return { kind: "settle", outcome: "decided" };
  const scores = args.answers.map((a) => a.score);
  if (scores.length >= 2 && Math.max(...scores) - Math.min(...scores) <= args.params.spread) {
    return { kind: "settle", outcome: "agreed" };
  }
  return { kind: "continue" };
}

export const sameDecision = (a: PolicyDecision, b: PolicyDecision): boolean =>
  a.kind === b.kind && (a.kind === "continue" || (b.kind === "settle" && a.outcome === b.outcome));

const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;
const decodeMajorityArgs = Schema.decodeUnknownResult(MajorityCheckArgsSchema);
const decodeScoreArgs = Schema.decodeUnknownResult(ScoreCheckArgsSchema);

/** Settles a majority judgment once `quorum` confident seats agree. */
export const majorityEvaluator: Evaluator<"guild/evaluator/majority/1"> = defineEvaluator({
  id: "guild/evaluator/majority/1",
  evaluate(args) {
    const decoded = decodeMajorityArgs(args, DECODE_OPTS);
    if (Result.isFailure(decoded)) {
      throw new EvaluatorError("INVALID_INPUT", decoded.failure.message);
    }
    return { holds: sameDecision(majorityDecision(decoded.success), decoded.success.expect) };
  },
});

/** Settles a score judgment once two answers agree within `spread`, or at the last rung. */
export const scoreEvaluator: Evaluator<"guild/evaluator/score/1"> = defineEvaluator({
  id: "guild/evaluator/score/1",
  evaluate(args) {
    const decoded = decodeScoreArgs(args, DECODE_OPTS);
    if (Result.isFailure(decoded)) {
      throw new EvaluatorError("INVALID_INPUT", decoded.failure.message);
    }
    return { holds: sameDecision(scoreDecision(decoded.success), decoded.success.expect) };
  },
});

export interface MajorityPolicy {
  readonly rungs: NonEmpty<JudgmentRung>;
  readonly policy: JudgmentPolicyDef;
}

const majorityParamsSpec = t.struct({
  quorum: t.int({ min: 1 }),
  thresholds: t.array(t.number({ min: 0, max: 1 })),
});

export function majorityPolicy(
  seats: readonly [LadderRung, LadderRung, ...LadderRung[]],
  last: JudgmentRung,
  quorum: number,
): MajorityPolicy {
  const n = seats.length;
  const least = Math.floor(n / 2) + 1;
  if (!Number.isInteger(quorum) || quorum < least || quorum > n) {
    throw new Error(
      `quorum ${String(quorum)} over ${String(n)} seats must be an integer from ${String(least)} to ${String(n)}`,
    );
  }
  const thresholds = seats.map((s) => s.threshold);
  const rungs: NonEmpty<JudgmentRung> = [
    { role: seats[0].role, label: seats[0].label },
    ...seats.slice(1).map((s): JudgmentRung => ({ role: s.role, label: s.label })),
    last,
  ];
  return Object.freeze({
    rungs,
    policy: Object.freeze({
      evaluator: majorityEvaluator.id,
      params: Object.freeze({ quorum, thresholds }),
      paramsSchema: majorityParamsSpec,
    }),
  });
}

const scoreParamsSpec = t.struct({ spread: t.int({ min: 0 }) });

export function scoreJudgment<const Q extends string>(def: {
  readonly question: Q;
  readonly questionVersion?: string;
  readonly input: AnyTypeDef;
  readonly scale?: { readonly min: number; readonly max: number };
  readonly rungs: NonEmpty<JudgmentRung>;
  readonly last: JudgmentRung;
  readonly spread: number;
}): JudgmentProtocolBundle<Q, "agreed" | "decided"> {
  if (def.scale !== undefined) {
    const { min, max } = def.scale;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min >= max) {
      throw new Error(`${def.question}: scale needs integers with min below max`);
    }
  }
  if (!Number.isInteger(def.spread) || def.spread < 0) {
    throw new Error(`${def.question}: spread must be an integer of at least 0`);
  }
  const scoreField =
    def.scale === undefined ? t.int() : t.int({ min: def.scale.min, max: def.scale.max });
  const rungs: NonEmpty<JudgmentRung> = [def.rungs[0], ...def.rungs.slice(1), def.last];
  return judgmentProtocol({
    question: def.question,
    ...(def.questionVersion !== undefined ? { questionVersion: def.questionVersion } : {}),
    input: def.input,
    rationale: engineeringText(),
    kind: customKind({
      fields: { score: scoreField },
      outcomes: SCORE_OUTCOMES,
      record: ["score"],
    }),
    rungs,
    policy: {
      evaluator: scoreEvaluator.id,
      params: { spread: def.spread },
      paramsSchema: scoreParamsSpec,
    },
  });
}
