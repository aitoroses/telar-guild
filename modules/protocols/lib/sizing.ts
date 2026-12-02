import {
  openChild,
  t,
  type AnyProtocol,
  type AnyRole,
  type ArgInput,
  type Effect,
} from "telar/spec";
import {
  ENGINEERING_TEXT_MAX,
  choiceKind,
  engineeringText,
  judgmentOverrideProtocol,
  judgmentProtocol,
  ladder,
  stdCompareChecks,
  typedRef,
  type JudgmentProtocolBundle,
  type StdCompareChecks,
} from "telar/std";
import { designPlan, head } from "./outcome-contracts.ts";
import { reviewer, user } from "./roles.ts";

export type SizeOutcome = "one" | "split";
export type SeenOutcome = "yes" | "no";

const QUESTION_VERSION = "1" as const;

export const outcomeCompare: StdCompareChecks<"guild"> = stdCompareChecks("guild");

export const OUTCOME_JUDGMENT_HEAD_FIELDS: Readonly<
  Record<string, { readonly field: string; readonly required: boolean }>
> = Object.freeze({
  "result-size": { field: "input", required: true },
  seen: { field: "input", required: true },
});

export interface OutcomeJudgments {
  readonly designSize: JudgmentProtocolBundle<"design-size", SizeOutcome>;
  readonly resultSize: JudgmentProtocolBundle<"result-size", SizeOutcome>;
  readonly seen: JudgmentProtocolBundle<"seen", SeenOutcome>;
  readonly protocols: readonly AnyProtocol[];
}

export const outcomeJudgments: OutcomeJudgments = (() => {
  const policy = ladder(
    [
      { role: reviewer, label: "cheap", threshold: 0.9 },
      { role: reviewer, label: "strong", threshold: 0.8 },
    ],
    { role: user, label: "user" },
  );
  const rationale = engineeringText(ENGINEERING_TEXT_MAX, "Why this option was chosen");
  const projectData = { project: t.string({ nonEmpty: true }) };
  const designSize = judgmentProtocol({
    question: "design-size",
    questionVersion: QUESTION_VERSION,
    input: designPlan,
    extraData: projectData,
    rationale,
    kind: choiceKind({ options: ["one", "split"], typedRef, annotated: true }),
    ...policy,
  });
  const resultSize = judgmentProtocol({
    question: "result-size",
    questionVersion: QUESTION_VERSION,
    input: head,
    extraData: projectData,
    rationale,
    kind: choiceKind({ options: ["one", "split"], typedRef, annotated: true }),
    ...policy,
  });
  const seen = judgmentProtocol({
    question: "seen",
    questionVersion: QUESTION_VERSION,
    input: head,
    extraData: projectData,
    rationale,
    kind: choiceKind({
      options: ["yes", "no"],
      evidenceRequired: true,
      typedRef,
      annotated: true,
    }),
    ...policy,
  });
  const bundles = [designSize, resultSize, seen] as const;
  const overrides = bundles
    .map((b) =>
      judgmentOverrideProtocol({
        question: b.question,
        outcomes: b.outcomes,
        rungs: policy.rungs,
        rationale,
        compareNumberCheck: outcomeCompare.number,
      }),
    )
    .filter((p): p is NonNullable<typeof p> => p !== undefined);
  return {
    designSize,
    resultSize,
    seen,
    protocols: [...bundles.map((b) => b.protocol), ...overrides],
  };
})();

export function openJudgment<Q extends string, O extends string>(
  judgment: JudgmentProtocolBundle<Q, O>,
  forRole: AnyRole,
  input: ArgInput,
  subject: ArgInput<string>,
  project: ArgInput<string>,
): Effect {
  return openChild(judgment.protocol, {
    for: forRole,
    data: {
      question: judgment.question,
      questionVersion: QUESTION_VERSION,
      outcomes: [...judgment.outcomes],
      input,
      subject,
      project,
    },
  });
}
