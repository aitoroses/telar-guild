import { createHash } from "node:crypto";
import * as Schema from "effect/Schema";
import {
  EngineeringText,
  PersonText,
  StdTypedRefSchema,
  type StdTypedRef,
} from "../../messages/index.ts";
import { canonicalJcs, maxScalarLength } from "../../primitives/index.ts";
import { lowerEffectSchema } from "./lower-schema.ts";
import { IdentifierString, Sha256Hex, type EffectDecl, type SchemaName } from "./types.ts";

export const QuestionId: Schema.brand<Schema.String, "QuestionId"> = IdentifierString.pipe(
  Schema.brand("QuestionId"),
);
export type QuestionId = typeof QuestionId.Type;
export const questionId: (value: string) => QuestionId = Schema.decodeUnknownSync(QuestionId);

export const QuestionVersion: Schema.brand<typeof Sha256Hex, "QuestionVersion"> = Sha256Hex.pipe(
  Schema.brand("QuestionVersion"),
);
export type QuestionVersion = typeof QuestionVersion.Type;

export const OneLine: typeof PersonText = PersonText.pipe(Schema.check(maxScalarLength(120)));
export type OneLine = typeof OneLine.Type;
export const oneLine: (value: string) => OneLine = Schema.decodeUnknownSync(OneLine);

export const questionText: (value: string) => PersonText = Schema.decodeUnknownSync(PersonText);

export const Probability: Schema.Finite = Schema.Finite.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  Schema.check(Schema.isLessThanOrEqualTo(1)),
);
export const Usd: Schema.Finite = Schema.Finite.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
);

export interface OptionDef<O extends string> {
  readonly id: O;
  readonly description: OneLine;
}

export interface QuestionDef<O extends string, I> {
  readonly id: QuestionId;
  readonly text: PersonText;
  readonly input: Schema.Decoder<I>;
  readonly options: readonly [OptionDef<O>, OptionDef<O>, ...OptionDef<O>[]];
  readonly requiresEvidence: boolean;
  readonly onSettle?: Partial<Record<O, readonly EffectDecl[]>>;
}

const QuestionBrand: unique symbol = Symbol("telar-guild/Question");

export interface Question<O extends string, I> extends QuestionDef<O, I> {
  readonly version: QuestionVersion;
  readonly [QuestionBrand]: true;
}

export class QuestionDefinitionError extends Error {
  override readonly name: string = "QuestionDefinitionError";
}

const isIdentifier = Schema.is(IdentifierString);
const decodeVersion = Schema.decodeUnknownSync(QuestionVersion);

export const contentVersion = (value: unknown): QuestionVersion =>
  decodeVersion(createHash("sha256").update(canonicalJcs(value), "utf8").digest("hex"));

export function defineQuestion<const O extends string, I>(def: QuestionDef<O, I>): Question<O, I> {
  const seen = new Set<string>();
  for (const option of def.options) {
    if (!isIdentifier(option.id)) {
      throw new QuestionDefinitionError(
        `${def.id}: option ${JSON.stringify(option.id)} is not an identifier`,
      );
    }
    if (seen.has(option.id)) {
      throw new QuestionDefinitionError(`${def.id}: duplicate option ${option.id}`);
    }
    seen.add(option.id);
  }
  const version = contentVersion({
    id: def.id,
    text: def.text,
    input: lowerEffectSchema(def.input),
    options: def.options,
    requiresEvidence: def.requiresEvidence,
    ...(def.onSettle !== undefined ? { onSettle: def.onSettle } : {}),
  });
  return { ...def, version, [QuestionBrand]: true };
}

export interface JudgmentSchemaOptions {
  readonly rationale?: Schema.Codec<string>;
  readonly typedRef?: Schema.Codec<StdTypedRef>;
  readonly annotated?: boolean;
  readonly refs?: ReadonlyMap<Schema.Top, SchemaName>;
}

export interface JudgmentAnswer<O extends string> {
  readonly option: O;
  readonly probability: number;
  readonly cost: number;
  readonly rationale: string;
  readonly evidence?: readonly StdTypedRef[];
}

export function judgmentAnswerSchema<O extends string, I>(
  q: Question<O, I>,
  options?: JudgmentSchemaOptions,
): Schema.Codec<JudgmentAnswer<O>> {
  const ref = options?.typedRef ?? StdTypedRefSchema;
  const ann = options?.annotated !== false;
  const optionBase = Schema.Literals(q.options.map((o) => o.id));
  const rationaleBase = options?.rationale ?? EngineeringText;
  const common = {
    option: ann
      ? optionBase.pipe(
          Schema.annotate({
            description: "Chosen option id from the question",
            telarAudience: "agent",
          }),
        )
      : optionBase,
    probability: ann
      ? Probability.pipe(
          Schema.annotate({
            description: "Confidence in the chosen option between 0 and 1",
            telarAudience: "agent",
          }),
        )
      : Probability,
    cost: ann
      ? Usd.pipe(
          Schema.annotate({
            description: "Estimated cost of this answer in USD",
            telarAudience: "agent",
          }),
        )
      : Usd,
    rationale: ann
      ? rationaleBase.pipe(Schema.annotate({ description: "Why this option was chosen" }))
      : rationaleBase,
  };
  const reqEv = Schema.NonEmptyArray(ref);
  const optEv = Schema.Array(ref);
  return q.requiresEvidence
    ? Schema.Struct({
        ...common,
        evidence: ann
          ? reqEv.pipe(
              Schema.annotate({
                description: "Typed references supporting this judgment",
                telarAudience: "person",
              }),
            )
          : reqEv,
      })
    : Schema.Struct({
        ...common,
        evidence: Schema.optionalKey(
          ann
            ? optEv.pipe(
                Schema.annotate({
                  description: "Optional typed references supporting this judgment",
                  telarAudience: "person",
                }),
              )
            : optEv,
        ),
      });
}
