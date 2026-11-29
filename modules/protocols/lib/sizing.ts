import { DesignPlanSchema, Head, type DesignPlanItem } from "../../messages/index.ts";
import * as B from "./builder.ts";
import { compareNumberNeed } from "./compare.ts";
import { judgmentOpenDataMap } from "./judgment-installation.ts";
import { defineQuestion, oneLine, questionId, questionText, type Question } from "./question.ts";
import { guildRoleName } from "./roles.ts";
import type { EffectDecl, NeedDecl, StateName, StepDecl } from "./types.ts";

const THEN = "then" as const;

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

export interface SizingStatesConfig<I> {
  readonly sizingState: StateName;
  readonly judgingState: StateName;
  readonly fitsStep: string;
  readonly tooBigStep: string;
  readonly oneStep: string;
  readonly splitStep: string;
  readonly linesField: string;
  readonly inputField: string;
  readonly question: Question<SizeOutcome, I>;
  readonly onProceedState: StateName;
  readonly onProceedEffects?: readonly EffectDecl[];
  readonly onSplitState: StateName;
}

const mk = (
  name: string,
  from: StateName,
  to: StateName,
  needs: readonly NeedDecl[],
  then?: readonly EffectDecl[],
): StepDecl =>
  B.stepDecl({ name: B.stepName(name), from, to, needs, ...(then ? { [THEN]: then } : {}) });

export function sizingStates<I>(c: SizingStatesConfig<I>): readonly StepDecl[] {
  const proto = B.protocolName(c.question.id);
  const where = { childField: "subject", parentField: "round" } as const;
  const settled = (st: string) =>
    B.childrenEndedInNeed({ protocol: proto, state: B.stateName(st), where, allowEmpty: false });
  return [
    mk(
      c.fitsStep,
      c.sizingState,
      c.onProceedState,
      [compareNumberNeed(B.fieldArg(c.linesField), "le", B.fieldArg("sizeLimit"))],
      c.onProceedEffects,
    ),
    mk(
      c.tooBigStep,
      c.sizingState,
      c.judgingState,
      [compareNumberNeed(B.fieldArg(c.linesField), "gt", B.fieldArg("sizeLimit"))],
      [
        {
          kind: "open-child",
          protocol: proto,
          forRole: guildRoleName("reviewer"),
          dataMap: judgmentOpenDataMap(c.question, B.fieldArg(c.inputField), B.fieldArg("round")),
        },
      ],
    ),
    mk(c.oneStep, c.judgingState, c.onProceedState, [settled("settled-one")], c.onProceedEffects),
    mk(c.splitStep, c.judgingState, c.onSplitState, [settled("settled-split")]),
  ];
}
