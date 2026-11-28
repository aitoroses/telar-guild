import * as Schema from "effect/Schema";
import type { GuildRole } from "../../primitives/index.ts";
import { Probability } from "./question.ts";
import { validatorId } from "./builder.ts";
import { IdentifierString, type EvaluatorId } from "./types.ts";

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

export type Policy<R extends string = GuildRole> = {
  readonly _tag: "Ladder";
  readonly rungs: readonly Rung<R>[];
  readonly last: FinalRung<R>;
  readonly [LadderBrand]: true;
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

export function ladder<R extends string = GuildRole>(
  rungs: readonly Rung<R>[],
  last: FinalRung<R>,
): Policy<R> {
  for (const rung of rungs) {
    if (!isProbability(rung.threshold)) {
      throw new PolicyDefinitionError(`threshold ${String(rung.threshold)} is not a probability`);
    }
  }
  assertSeats([...rungs, last]);
  return { _tag: "Ladder", rungs, last, [LadderBrand]: true };
}

export const policySeats = <R extends string>(policy: Policy<R>): readonly FinalRung<R>[] => [
  ...policy.rungs,
  policy.last,
];

export const LadderParamsSchema: Schema.Struct<{
  readonly thresholds: Schema.$Array<Schema.Finite>;
}> = Schema.Struct({ thresholds: Schema.Array(Probability) });

export interface PolicyEvaluation {
  readonly evaluator: EvaluatorId;
  readonly params: { readonly thresholds: readonly number[] };
  readonly paramsSchema: Schema.Top;
}

const LADDER_EVALUATOR = validatorId("telar.std/ladder/1");

export const policyEvaluation = <R extends string>(policy: Policy<R>): PolicyEvaluation => ({
  evaluator: LADDER_EVALUATOR,
  params: { thresholds: policy.rungs.map((r) => r.threshold) },
  paramsSchema: LadderParamsSchema,
});
