// Legacy Effect Schema decoders kept only until sibling protocols
// (conversation, outcome, reading, judgment) finish porting off lowerEffectSchema.
// Delete with guild-legacy.ts in C3.
import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  BRIEF_VALIDATOR_ID,
  ENGINEERING_TEXT_MAX,
  PROSE_VALIDATOR_ID,
  type StdTypedRef,
} from "telar/std";
import { maxScalarLength } from "../../primitives/index.ts";
import { StdTypedRefSchema } from "./refs.ts";

export const PersonText: Schema.brand<typeof Schema.NonEmptyString, "PersonText"> =
  Schema.NonEmptyString.pipe(
    Schema.brand("PersonText"),
    Schema.annotate({ telarValidator: PROSE_VALIDATOR_ID, telarAudience: "person" }),
  );
export type PersonText = typeof PersonText.Type;

const cappedAgentText = (max: number): typeof Schema.NonEmptyString =>
  Schema.NonEmptyString.pipe(
    Schema.check(maxScalarLength(max)),
    Schema.annotate({ telarAudience: "agent" }),
  );

export const EngineeringText: typeof Schema.NonEmptyString = cappedAgentText(ENGINEERING_TEXT_MAX);

export function engineeringText(max: number, description: string): Schema.Codec<string> {
  return cappedAgentText(max).pipe(Schema.annotate({ description }));
}

export const OptionId: Schema.brand<typeof Schema.NonEmptyString, "OptionId"> =
  Schema.NonEmptyString.pipe(
    Schema.brand("OptionId"),
    Schema.annotate({ telarAudience: "agent", description: "Stable identifier for this option" }),
  );
export type OptionId = typeof OptionId.Type;
export const optionId: (value: string) => OptionId = Schema.decodeUnknownSync(OptionId);

const briefText = (maxLength: number, description: string) =>
  Schema.NonEmptyString.pipe(
    Schema.check(maxScalarLength(maxLength)),
    Schema.annotate({ description, telarAudience: "person" }),
  );

const urgency = ["low", "normal", "blocking"] as const;

export interface StdBriefOption {
  readonly id: OptionId;
  readonly label: string;
  readonly consequence: string;
}

export interface StdBriefRecommendation {
  readonly optionId: OptionId;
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

export type Brief = StdBrief;

export const StdBriefOptionSchema: Schema.Decoder<StdBriefOption> = Schema.Struct({
  id: OptionId,
  label: briefText(40, "The option, in a few words"),
  consequence: briefText(200, "What happens if this option is chosen"),
});

export const StdBriefRecommendationSchema: Schema.Decoder<StdBriefRecommendation> = Schema.Struct({
  optionId: OptionId,
  reason: briefText(200, "Why this option"),
}).pipe(
  Schema.annotate({
    description: "Recommended option id and why it wins",
    telarAudience: "person",
  }),
);

export const StdBriefUrgencySchema: Schema.Codec<StdBriefUrgency> = Schema.Literals(urgency).pipe(
  Schema.annotate({
    description: "How urgently the reader must respond",
    telarAudience: "person",
    examples: ["normal", "blocking"],
  }),
);

export const BriefSchema: Schema.Decoder<StdBrief> = Schema.Struct({
  headline: briefText(80, "What happened, in one line"),
  context: briefText(600, "Why it matters, with no id outside evidence"),
  ask: briefText(140, "What is needed from the reader"),
  options: Schema.NonEmptyArray(StdBriefOptionSchema).pipe(
    Schema.annotate({
      description: "Distinct choices with their consequences",
      telarAudience: "person",
    }),
  ),
  recommendation: StdBriefRecommendationSchema,
  evidence: Schema.Array(StdTypedRefSchema).pipe(
    Schema.annotate({
      description: "Typed references backing this Brief",
      telarAudience: "person",
    }),
  ),
  urgency: StdBriefUrgencySchema,
}).pipe(
  Schema.annotate({
    telarValidator: BRIEF_VALIDATOR_ID,
    description: "Structured Brief for a person",
  }),
);

export const StdBriefSchema: Schema.Decoder<StdBrief> = BriefSchema;

const decodeBriefResult = Schema.decodeUnknownResult(BriefSchema);

export function decodeStdBrief(raw: unknown): Result.Result<StdBrief, Schema.SchemaError> {
  return decodeBriefResult(raw, { onExcessProperty: "error" });
}
