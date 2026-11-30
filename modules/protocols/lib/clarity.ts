import { emit, field, type Protocol } from "telar/spec";
import {
  ENGINEERING_TEXT_MAX,
  choiceKind,
  engineeringText,
  judgmentOverrideProtocol,
  judgmentProtocol,
  ladder,
  stdBrief,
  stdCompareChecks,
  typedRef,
  type JudgmentProtocolBundle,
} from "telar/std";
import { briefReturned } from "./conversation-contracts.ts";
import { architect, chiefOfStaff, reviewer } from "./roles.ts";

export const CLARITY_QUESTION_ID = "clarity" as const;
export const CLARITY_QUESTION_VERSION = "clarity/1" as const;

const clarityLadder = ladder([{ role: reviewer, label: "cheap", threshold: 0.9 }], {
  role: architect,
  label: "strong",
});

const clarityRationale = engineeringText(ENGINEERING_TEXT_MAX, "Why this option was chosen");

export const clarityJudgment: JudgmentProtocolBundle<"clarity", "yes" | "missing"> =
  judgmentProtocol({
    question: CLARITY_QUESTION_ID,
    questionVersion: CLARITY_QUESTION_VERSION,
    input: stdBrief,
    rationale: clarityRationale,
    kind: choiceKind({
      options: ["yes", "missing"],
      evidenceRequired: false,
      typedRef,
      annotated: true,
    }),
    ...clarityLadder,
    outcomeEffects: {
      missing: [
        emit(briefReturned, {
          to: chiefOfStaff,
          payload: { missing: field<string>("lastRationale") },
        }),
      ],
    },
  });

export const clarityOverride: Protocol<"clarity-override", string, "overridden"> = (() => {
  const override = judgmentOverrideProtocol({
    question: CLARITY_QUESTION_ID,
    outcomes: clarityJudgment.outcomes,
    rungs: clarityLadder.rungs,
    rationale: clarityRationale,
    compareNumberCheck: stdCompareChecks("guild").number,
  });
  if (override === undefined) {
    throw new Error("clarity ladder requires an override protocol");
  }
  return override;
})();
