import * as Schema from "effect/Schema";
import { EngineeringText, PersonText } from "../../messages/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import { checkId } from "./builder.ts";
import { generateJudgment } from "./judgment.ts";
import type { JudgmentProtocol } from "./judgment-types.ts";
import type { JudgmentOpenData } from "./judgment-installation.ts";
import {
  answerRecordFields,
  PolicyDefinitionError,
  PolicyExpectSchema,
  type AnswerRecordFields,
  type FinalRung,
  type PolicyDecision,
} from "./policy.ts";
import { contentVersion, Usd, type QuestionId, type QuestionVersion } from "./question.ts";
import { lowerEffectSchema } from "./lower-schema.ts";

export interface ScoreScale {
  readonly min: number;
  readonly max: number;
}

export interface ScoreDef<I, R extends string = GuildRole> {
  readonly id: QuestionId;
  readonly text: PersonText;
  readonly input: Schema.Decoder<I>;
  readonly scale?: ScoreScale;
  readonly rungs: readonly [FinalRung<R>, ...FinalRung<R>[]];
  readonly last: FinalRung<R>;
  readonly spread: number;
}

const ScoreBrand: unique symbol = Symbol("telar-guild/Score");

export interface Score<I, R extends string = GuildRole> extends ScoreDef<I, R> {
  readonly version: QuestionVersion;
  readonly [ScoreBrand]: true;
}

export const SCORE_OUTCOMES: readonly ["agreed", "decided"] = ["agreed", "decided"];

export function defineScore<I, R extends string = GuildRole>(def: ScoreDef<I, R>): Score<I, R> {
  const { scale } = def;
  if (scale !== undefined) {
    if (!Number.isInteger(scale.min) || !Number.isInteger(scale.max) || scale.min >= scale.max) {
      throw new PolicyDefinitionError(`${def.id}: scale needs integers with min below max`);
    }
  }
  if (!Number.isInteger(def.spread) || def.spread < 0) {
    throw new PolicyDefinitionError(`${def.id}: spread must be an integer of at least 0`);
  }
  const seats = new Set([...def.rungs, def.last].map((r) => `${r.role}/${r.label}`));
  if (seats.size !== def.rungs.length + 1) {
    throw new PolicyDefinitionError(`${def.id}: two rungs of one role share a label`);
  }
  const version = contentVersion({
    id: def.id,
    text: def.text,
    input: lowerEffectSchema(def.input),
    ...(scale !== undefined ? { scale } : {}),
    rungs: def.rungs,
    last: def.last,
    spread: def.spread,
  });
  return { ...def, version, [ScoreBrand]: true };
}

export const ScoreParamsSchema: Schema.Struct<{ readonly spread: Schema.Int }> = Schema.Struct({
  spread: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
});

export function scoreAnswerSchema<I, R extends string>(
  score: Score<I, R>,
  options?: { readonly rationale?: Schema.Codec<string> },
): Schema.Top {
  const value =
    score.scale === undefined
      ? Schema.Int
      : Schema.Int.pipe(
          Schema.check(Schema.isGreaterThanOrEqualTo(score.scale.min)),
          Schema.check(Schema.isLessThanOrEqualTo(score.scale.max)),
        );
  return Schema.Struct({
    score: value,
    cost: Usd,
    rationale: options?.rationale ?? EngineeringText,
  });
}

export function scoreProtocol<I, R extends string>(
  score: Score<I, R>,
  options?: { readonly rationale?: Schema.Codec<string> },
): JudgmentProtocol {
  const rationale = options?.rationale ?? EngineeringText;
  return generateJudgment({
    question: score.id,
    questionVersion: score.version,
    input: score.input,
    rationale,
    kind: {
      answer: scoreAnswerSchema(score, { rationale }),
      outcomes: SCORE_OUTCOMES,
      record: ["score"],
    },
    rungs: [...score.rungs, score.last],
    policy: {
      evaluator: checkId("guild.score"),
      params: { spread: score.spread },
      paramsSchema: ScoreParamsSchema,
    },
  });
}

export const scoreOpenData = <I, R extends string>(
  score: Score<I, R>,
  input: NoInfer<I>,
): JudgmentOpenData => ({
  question: score.id,
  questionVersion: score.version,
  outcomes: SCORE_OUTCOMES,
  input: Schema.encodeSync(Schema.toType(score.input))(input),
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

export function scoreDecision(args: typeof ScoreCheckArgsSchema.Type): PolicyDecision {
  if (args.rung >= args.rungCount - 1) return { kind: "settle", outcome: "decided" };
  const scores = args.answers.map((a) => a.score);
  if (scores.length >= 2 && Math.max(...scores) - Math.min(...scores) <= args.params.spread) {
    return { kind: "settle", outcome: "agreed" };
  }
  return { kind: "continue" };
}
