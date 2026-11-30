import {
  openChild,
  type AnyProtocol,
  type AnyRole,
  type ArgInput,
  type Effect,
  type Role,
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
import type { CaseHeadField } from "./field-table.ts";
import { designPlan, head } from "./outcome-contracts.ts";

export type SizeOutcome = "one" | "split";
export type SeenOutcome = "yes" | "no";

const QUESTION_VERSION = "1" as const;

export const outcomeCompare: StdCompareChecks<"guild"> = stdCompareChecks("guild");

export const OUTCOME_JUDGMENT_HEAD_FIELDS: Readonly<Record<string, CaseHeadField>> = Object.freeze({
  "result-size": { field: "input", required: true },
  seen: { field: "input", required: true },
});

export interface OutcomeJudgmentSeats {
  readonly reviewer: Role<"reviewer">;
  readonly architect: Role<"architect">;
  readonly user: Role<"user">;
}

export interface OutcomeJudgments {
  readonly designSize: JudgmentProtocolBundle<"design-size", SizeOutcome>;
  readonly resultSize: JudgmentProtocolBundle<"result-size", SizeOutcome>;
  readonly seen: JudgmentProtocolBundle<"seen", SeenOutcome>;
  readonly protocols: readonly AnyProtocol[];
  readonly rungLabels: Readonly<Record<string, readonly [string, ...string[]]>>;
}

export function outcomeJudgments(seats: OutcomeJudgmentSeats): OutcomeJudgments {
  const policy = ladder(
    [
      { role: seats.reviewer, label: "cheap", threshold: 0.9 },
      { role: seats.architect, label: "strong", threshold: 0.8 },
    ],
    { role: seats.user, label: "user" },
  );
  const rationale = engineeringText(ENGINEERING_TEXT_MAX, "Why this option was chosen");
  const designSize = judgmentProtocol({
    question: "design-size",
    questionVersion: QUESTION_VERSION,
    input: designPlan,
    rationale,
    kind: choiceKind({ options: ["one", "split"], typedRef, annotated: true }),
    ...policy,
  });
  const resultSize = judgmentProtocol({
    question: "result-size",
    questionVersion: QUESTION_VERSION,
    input: head,
    rationale,
    kind: choiceKind({ options: ["one", "split"], typedRef, annotated: true }),
    ...policy,
  });
  const seen = judgmentProtocol({
    question: "seen",
    questionVersion: QUESTION_VERSION,
    input: head,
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
    rungLabels: designSize.rungLabels,
  };
}

export function openJudgment<Q extends string, O extends string>(
  judgment: JudgmentProtocolBundle<Q, O>,
  reviewer: AnyRole,
  input: ArgInput,
  subject: ArgInput<string>,
): Effect {
  return openChild(judgment.protocol, {
    for: reviewer,
    data: {
      question: judgment.question,
      questionVersion: QUESTION_VERSION,
      outcomes: [...judgment.outcomes],
      input,
      subject,
    },
  });
}
