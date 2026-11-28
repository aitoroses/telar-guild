import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { StdTypedRefSchema, type StdTypedRef } from "./refs.ts";

export const BRIEF_VALIDATOR_ID = "telar.std/brief/1" as const;

export interface StdBriefOption {
  readonly id: string;
  readonly label: string;
  readonly consequence: string;
}

export interface StdBriefRecommendation {
  readonly optionId: string;
  readonly reason: string;
}

export type StdBriefUrgency = "low" | "normal" | "blocking";

export interface StdBrief {
  readonly headline: string;
  readonly context: string;
  readonly ask: string;
  readonly options: readonly [StdBriefOption, ...StdBriefOption[]];
  readonly recommendation: StdBriefRecommendation;
  readonly evidence: readonly StdTypedRef[];
  readonly urgency: StdBriefUrgency;
}

export const StdBriefOptionSchema: Schema.Codec<StdBriefOption> = Schema.Struct({
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  consequence: Schema.NonEmptyString,
});

export const StdBriefRecommendationSchema: Schema.Codec<StdBriefRecommendation> = Schema.Struct({
  optionId: Schema.NonEmptyString,
  reason: Schema.NonEmptyString,
});

export const StdBriefUrgencySchema: Schema.Codec<StdBriefUrgency> = Schema.Literals([
  "low",
  "normal",
  "blocking",
]);

const briefOptionIntegrity = Schema.makeFilter<StdBrief>(
  (b) => {
    const ids = new Set(b.options.map((o) => o.id));
    if (ids.size !== b.options.length) {
      return "Brief options must have unique ids";
    }
    if (!ids.has(b.recommendation.optionId)) {
      return `Brief recommendation optionId "${b.recommendation.optionId}" not found in options`;
    }
    return undefined;
  },
  {
    identifier: "StdBriefOptionIntegrity",
    telarValidator: BRIEF_VALIDATOR_ID,
  },
);

export const StdBriefSchema: Schema.Codec<StdBrief> = Schema.Struct({
  headline: Schema.NonEmptyString,
  context: Schema.NonEmptyString,
  ask: Schema.NonEmptyString,
  options: Schema.NonEmptyArray(StdBriefOptionSchema),
  recommendation: StdBriefRecommendationSchema,
  evidence: Schema.Array(StdTypedRefSchema),
  urgency: StdBriefUrgencySchema,
}).pipe(Schema.check(briefOptionIntegrity));

const decodeBriefResult = Schema.decodeUnknownResult(StdBriefSchema);

export function decodeStdBrief(raw: unknown): Result.Result<StdBrief, Schema.SchemaError> {
  return decodeBriefResult(raw, { onExcessProperty: "error" });
}

export interface NoAck {
  readonly kind: "none";
}

export const NoAckSchema: Schema.Codec<NoAck> = Schema.Struct({
  kind: Schema.Literal("none"),
});

export const NO_ACK: NoAck = Object.freeze({ kind: "none" });
