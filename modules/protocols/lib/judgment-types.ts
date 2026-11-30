import type * as Schema from "effect/Schema";
import type { QuestionId, QuestionVersion } from "./question.ts";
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
    readonly params: T.JsonObject;
    readonly paramsSchema: Schema.Top;
  };
  readonly outcomeEffects?: Partial<Rec<readonly T.EffectDecl[]>>;
  readonly refs?: ReadonlyMap<Schema.Top, T.SchemaName>;
}

export class JudgmentGeneratorError extends Error {
  override readonly name: string = "JudgmentGeneratorError";
}
