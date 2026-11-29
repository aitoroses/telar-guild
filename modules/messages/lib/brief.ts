import type * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  contract,
  t,
  type Brand,
  type Infer,
  type NonEmpty,
  type StructContract,
  type TypeDef,
} from "telar/spec";
import { maxScalarLength } from "../../primitives/index.ts";
import { StdTypedRefSchema, TypedRefContract, type StdTypedRef } from "./refs.ts";

export const PROSE_VALIDATOR_ID = "telar.std/prose/1" as const;
export const BRIEF_VALIDATOR_ID = "telar.std/brief/2" as const;

export const PersonText: Schema.brand<typeof Schema.NonEmptyString, "PersonText"> =
  Schema.NonEmptyString.pipe(
    Schema.brand("PersonText"),
    Schema.annotate({ telarValidator: PROSE_VALIDATOR_ID, telarAudience: "person" }),
  );
export type PersonText = typeof PersonText.Type;

export const ENGINEERING_TEXT_MAX = 2000;

const cappedAgentText = (max: number): typeof Schema.NonEmptyString =>
  Schema.NonEmptyString.pipe(
    Schema.check(maxScalarLength(max)),
    Schema.annotate({ telarAudience: "agent" }),
  );

export const EngineeringText: typeof Schema.NonEmptyString = cappedAgentText(ENGINEERING_TEXT_MAX);

export function engineeringText(max: number, description: string): Schema.Codec<string> {
  return cappedAgentText(max).pipe(Schema.annotate({ description }));
}

const optionIdDescription = "Stable identifier for this option";

export const OptionId: Schema.brand<typeof Schema.NonEmptyString, "OptionId"> =
  Schema.NonEmptyString.pipe(
    Schema.brand("OptionId"),
    Schema.annotate({ telarAudience: "agent", description: optionIdDescription }),
  );
export type OptionId = typeof OptionId.Type;
export const optionId: (value: string) => OptionId = Schema.decodeUnknownSync(OptionId);

const briefText = (maxLength: number, description: string) => ({
  schema: Schema.NonEmptyString.pipe(
    Schema.check(maxScalarLength(maxLength)),
    Schema.annotate({ description, telarAudience: "person" }),
  ),
  field: t.string({ nonEmpty: true, maxLength, description, audience: "person" }),
});

const headline = briefText(80, "What happened, in one line");
const context = briefText(600, "Why it matters, with no id outside evidence");
const ask = briefText(140, "What is needed from the reader");
const label = briefText(40, "The option, in a few words");
const consequence = briefText(200, "What happens if this option is chosen");
const reason = briefText(200, "Why this option");
const urgency = ["low", "normal", "blocking"] as const;
const urgencyExamples = ["normal", "blocking"] as const;
const urgencyDescription = "How urgently the reader must respond";
const optionsDescription = "Distinct choices with their consequences";
const recommendationDescription = "Recommended option id and why it wins";
const evidenceDescription = "Typed references backing this Brief";
const briefDescription = "Structured Brief for a person";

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
  label: label.schema,
  consequence: consequence.schema,
});

export const StdBriefRecommendationSchema: Schema.Decoder<StdBriefRecommendation> = Schema.Struct({
  optionId: OptionId,
  reason: reason.schema,
}).pipe(
  Schema.annotate({
    description: recommendationDescription,
    telarAudience: "person",
  }),
);

export const StdBriefUrgencySchema: Schema.Codec<StdBriefUrgency> = Schema.Literals(urgency).pipe(
  Schema.annotate({
    description: urgencyDescription,
    telarAudience: "person",
    examples: urgencyExamples,
  }),
);

export const BriefSchema: Schema.Decoder<StdBrief> = Schema.Struct({
  headline: headline.schema,
  context: context.schema,
  ask: ask.schema,
  options: Schema.NonEmptyArray(StdBriefOptionSchema).pipe(
    Schema.annotate({
      description: optionsDescription,
      telarAudience: "person",
    }),
  ),
  recommendation: StdBriefRecommendationSchema,
  evidence: Schema.Array(StdTypedRefSchema).pipe(
    Schema.annotate({
      description: evidenceDescription,
      telarAudience: "person",
    }),
  ),
  urgency: StdBriefUrgencySchema,
}).pipe(
  Schema.annotate({
    telarValidator: BRIEF_VALIDATOR_ID,
    description: briefDescription,
  }),
);

export const StdBriefSchema: Schema.Decoder<StdBrief> = BriefSchema;

const optionIdField = t.string({
  nonEmpty: true,
  brand: "OptionId",
  audience: "agent",
  description: optionIdDescription,
});
type OptionFields = {
  readonly id: TypeDef<Brand<string, "OptionId">>;
  readonly label: TypeDef<string>;
  readonly consequence: TypeDef<string>;
};
type RecommendationFields = {
  readonly optionId: OptionFields["id"];
  readonly reason: TypeDef<string>;
};
const briefOption: StructContract<"brief-option", OptionFields> = contract("brief-option", {
  id: optionIdField,
  label: label.field,
  consequence: consequence.field,
});
const briefRecommendation: StructContract<"brief-recommendation", RecommendationFields> = contract(
  "brief-recommendation",
  { optionId: optionIdField, reason: reason.field },
  { audience: "person", description: recommendationDescription },
);
export type BriefFields = {
  readonly headline: TypeDef<string>;
  readonly context: TypeDef<string>;
  readonly ask: TypeDef<string>;
  readonly options: TypeDef<NonEmpty<Infer<typeof briefOption>>>;
  readonly recommendation: typeof briefRecommendation;
  readonly evidence: TypeDef<readonly StdTypedRef[]>;
  readonly urgency: TypeDef<StdBriefUrgency>;
};
const briefFields: BriefFields = {
  headline: headline.field,
  context: context.field,
  ask: ask.field,
  options: t.array(briefOption, {
    nonEmpty: true,
    audience: "person",
    description: optionsDescription,
  }),
  recommendation: briefRecommendation,
  evidence: t.array(TypedRefContract, { audience: "person", description: evidenceDescription }),
  urgency: t.enum(urgency, {
    audience: "person",
    description: urgencyDescription,
    examples: urgencyExamples,
  }),
};
export const BriefContract: StructContract<"std-brief", BriefFields> = contract(
  "std-brief",
  briefFields,
  { validator: BRIEF_VALIDATOR_ID, description: briefDescription },
);

const decodeBriefResult = Schema.decodeUnknownResult(BriefSchema);

export function decodeStdBrief(raw: unknown): Result.Result<StdBrief, Schema.SchemaError> {
  return decodeBriefResult(raw, { onExcessProperty: "error" });
}
