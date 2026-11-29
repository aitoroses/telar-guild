import { openChild, protocolRef, type AnyRole, type ArgInput, type Effect } from "telar/spec";
import { DesignPlanSchema, Head, type DesignPlanItem } from "../../messages/index.ts";
import { defineQuestion, oneLine, questionId, questionText, type Question } from "./question.ts";

export type SizeOutcome = "one" | "split";

export const DESIGN_SIZE_QUESTION: Question<
  SizeOutcome,
  readonly [DesignPlanItem, ...DesignPlanItem[]]
> = defineQuestion({
  id: questionId("design-size"),
  text: questionText("Can this design be reviewed as one outcome or should it split?"),
  input: DesignPlanSchema,
  options: [
    { id: "one", description: oneLine("Review and build this design as one outcome") },
    { id: "split", description: oneLine("Split this design into smaller child outcomes") },
  ],
  requiresEvidence: false,
});

export const RESULT_SIZE_QUESTION: Question<SizeOutcome, Head> = defineQuestion({
  id: questionId("result-size"),
  text: questionText("Can this result be reviewed as one change or should it split?"),
  input: Head,
  options: [
    { id: "one", description: oneLine("Review this result as one change") },
    { id: "split", description: oneLine("Split this change into smaller child outcomes") },
  ],
  requiresEvidence: false,
});

export const SEEN_QUESTION: Question<"yes" | "no", Head> = defineQuestion({
  id: questionId("seen"),
  text: questionText("Has this head been observed working in production with evidence?"),
  input: Head,
  options: [
    { id: "yes", description: oneLine("Observed working in production with concrete evidence") },
    { id: "no", description: oneLine("Not yet observed working in production") },
  ],
  requiresEvidence: true,
});

export function openJudgment(
  question: Question<string, unknown>,
  reviewer: AnyRole,
  input: ArgInput,
  subject: ArgInput<string>,
): Effect {
  return openChild(protocolRef(question.id), {
    for: reviewer,
    data: {
      question: question.id,
      questionVersion: question.version,
      outcomes: question.options.map((option) => option.id),
      input,
      subject,
    },
  });
}
