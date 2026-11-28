import * as Schema from "effect/Schema";
import type { GuildRole } from "../../primitives/index.ts";
import { Probability } from "./question.ts";
import { checkId, validatorId } from "./builder.ts";
import { IdentifierString, type EvaluatorId, type JsonObject } from "./types.ts";

export const RungLabel: Schema.brand<Schema.String, "RungLabel"> = IdentifierString.pipe(
  Schema.brand("RungLabel"),
);
export type RungLabel = typeof RungLabel.Type;
export const rungLabel: (value: string) => RungLabel = Schema.decodeUnknownSync(RungLabel);

export interface FinalRung<R extends string = GuildRole> {
  readonly role: R;
  readonly label: RungLabel;
}

export interface Rung<R extends string = GuildRole> extends FinalRung<R> {
  readonly threshold: number;
}

const LadderBrand: unique symbol = Symbol("telar-guild/Ladder");
const MajorityBrand: unique symbol = Symbol("telar-guild/Majority");

export type Policy<R extends string = GuildRole> =
  | {
      readonly _tag: "Ladder";
      readonly rungs: readonly Rung<R>[];
      readonly last: FinalRung<R>;
      readonly [LadderBrand]: true;
    }
  | {
      readonly _tag: "Majority";
      readonly seats: readonly [Rung<R>, Rung<R>, ...Rung<R>[]];
      readonly last: FinalRung<R>;
      readonly quorum: number;
      readonly [MajorityBrand]: true;
    };

export class PolicyDefinitionError extends Error {
  override readonly name: string = "PolicyDefinitionError";
}

const isProbability = Schema.is(Probability);

function assertSeats<R extends string>(rungs: readonly FinalRung<R>[]): void {
  const seen = new Set<string>();
  for (const { role, label } of rungs) {
    const key = `${role}/${label}`;
    if (seen.has(key)) {
      throw new PolicyDefinitionError(`two rungs of role ${role} share the label ${label}`);
    }
    seen.add(key);
  }
}

function assertRungs<R extends string>(rungs: readonly Rung<R>[], last: FinalRung<R>): void {
  for (const rung of rungs) {
    if (!isProbability(rung.threshold)) {
      throw new PolicyDefinitionError(`threshold ${String(rung.threshold)} is not a probability`);
    }
  }
  assertSeats([...rungs, last]);
}

export function ladder<R extends string = GuildRole>(
  rungs: readonly Rung<R>[],
  last: FinalRung<R>,
): Policy<R> {
  assertRungs(rungs, last);
  return { _tag: "Ladder", rungs, last, [LadderBrand]: true };
}

export function majority<R extends string = GuildRole>(
  seats: readonly [Rung<R>, Rung<R>, ...Rung<R>[]],
  last: FinalRung<R>,
  quorum: number,
): Policy<R> {
  assertRungs(seats, last);
  const n = seats.length;
  const least = Math.floor(n / 2) + 1;
  if (!Number.isInteger(quorum) || quorum < least || quorum > n) {
    throw new PolicyDefinitionError(
      `quorum ${String(quorum)} over ${String(n)} seats must be an integer from ${String(least)} to ${String(n)}`,
    );
  }
  return { _tag: "Majority", seats, last, quorum, [MajorityBrand]: true };
}

const policyRungs = <R extends string>(policy: Policy<R>): readonly Rung<R>[] =>
  policy["_tag"] === "Ladder" ? policy.rungs : policy.seats;

export const policySeats = <R extends string>(policy: Policy<R>): readonly FinalRung<R>[] => [
  ...policyRungs(policy),
  policy.last,
];

export const LadderParamsSchema: Schema.Struct<{
  readonly thresholds: Schema.$Array<Schema.Finite>;
}> = Schema.Struct({ thresholds: Schema.Array(Probability) });

export const MajorityParamsSchema: Schema.Struct<{
  readonly quorum: Schema.Int;
  readonly thresholds: Schema.$Array<Schema.Finite>;
}> = Schema.Struct({
  quorum: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  thresholds: Schema.Array(Probability),
});

export interface PolicyEvaluation {
  readonly evaluator: EvaluatorId;
  readonly params: JsonObject;
  readonly paramsSchema: Schema.Top;
}

const LADDER_EVALUATOR = validatorId("telar.std/ladder/1");
const MAJORITY_EVALUATOR = checkId("guild.majority");

export const policyEvaluation = <R extends string>(policy: Policy<R>): PolicyEvaluation => {
  const thresholds = policyRungs(policy).map((r) => r.threshold);
  return policy["_tag"] === "Ladder"
    ? { evaluator: LADDER_EVALUATOR, params: { thresholds }, paramsSchema: LadderParamsSchema }
    : {
        evaluator: MAJORITY_EVALUATOR,
        params: { quorum: policy.quorum, thresholds },
        paramsSchema: MajorityParamsSchema,
      };
};

const RungIndex: Schema.Int = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const NE = Schema.NonEmptyString;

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

export const answerRecordFields: AnswerRecordFields = {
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

export const sameDecision = (a: PolicyDecision, b: PolicyDecision): boolean =>
  a.kind === b.kind && (a.kind === "continue" || (b.kind === "settle" && a.outcome === b.outcome));
