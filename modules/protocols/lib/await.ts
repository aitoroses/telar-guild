import {
  answer,
  caseRef,
  casesEnded,
  engine,
  fromAnswer,
  guide,
  literal,
  set,
  step,
  t,
  type AnyContract,
  type AnyRole,
  type CaseRef,
  type Effect,
  type EngineFieldDef,
  type FieldRef,
  type Guide,
  type Need,
  type OptionalType,
  type Step,
  type StepBoundInput,
  type TypeDef,
} from "telar/spec";
import { engineeringText, stdCompareChecks } from "telar/std";
import type { Decision, DecisionRecord } from "../../messages/index.ts";
import { decisionsField, recordDecisions } from "./decisions.ts";

const compareString = stdCompareChecks("guild").string;

/** Engine fields a protocol keeps while a case awaits other cases (ADR 0098, ADR 0105, ADR 0108). */
export const awaitFields: {
  readonly awaits: EngineFieldDef<TypeDef<readonly CaseRef[]>>;
  readonly awaitReason: EngineFieldDef<OptionalType<TypeDef<string>>>;
} = {
  awaits: engine(t.array(caseRef), { default: [] }),
  awaitReason: engine(t.optional(engineeringText(2000)), { allowFromParentEffect: false }),
};

export type AwaitVariantFields = {
  readonly cases: TypeDef<readonly [CaseRef, ...CaseRef[]]>;
  readonly reason: TypeDef<string>;
};

export type AwaitVariantWithDecisionsFields = AwaitVariantFields & {
  readonly decisions: TypeDef<readonly Decision[]>;
};

/** Await variant schema for contracts without a decisions field. */
export const awaitVariant = (description: string): AwaitVariantFields => ({
  cases: t.array(caseRef, { nonEmpty: true, audience: "agent", description }),
  reason: engineeringText(2000, "What the answer needs from those cases"),
});

/** Await variant schema for contracts that carry a decisions field. */
export const awaitVariantWithDecisions = (
  description: string,
): AwaitVariantWithDecisionsFields => ({
  ...awaitVariant(description),
  decisions: decisionsField,
});

const DEFAULT_AWAIT_GUIDE = guide`When this debt can only be answered after another open case ends, answer Await with its case ids and the reason, and end the turn; the case owes nothing while awaiting and returns here once every awaited case has ended. Never await this case or an ancestor.`;

export interface AwaitStepsInput<From extends string, Awaiting extends string> {
  readonly from: From;
  readonly awaiting: Awaiting;
  readonly role: AnyRole | readonly [AnyRole, ...AnyRole[]];
  readonly contract: AnyContract;
  readonly awaits: FieldRef<string, readonly CaseRef[]>;
  readonly awaitReason: FieldRef<string, string | undefined>;
  /** Set when several origins share one awaiting state, so casesEnded returns to the right one. */
  readonly awaitFrom?: FieldRef<string, string>;
  /** Set when the Await variant carries decisions to record on the case. */
  readonly decisions?: FieldRef<string, readonly DecisionRecord[]>;
  readonly bound: StepBoundInput;
  readonly guards?: readonly Need[];
  readonly extraThen?: readonly Effect[];
  readonly enterName?: string;
  readonly returnName?: string;
  /** Set false when another enter step already emits the shared return step from awaiting. */
  readonly includeReturn?: boolean;
  readonly guide?: Guide;
}

/**
 * Emits the Await enter step (from -> awaiting, recording awaits, awaitReason, optional awaitFrom
 * and decisions) and the automatic return step (awaiting -> from on casesEnded, clearing awaits).
 */
export function awaitSteps<const From extends string, const Awaiting extends string>(
  input: AwaitStepsInput<From, Awaiting>,
): readonly Step<string, From | Awaiting, From | Awaiting>[] {
  const {
    from,
    awaiting,
    role,
    contract: shape,
    awaits,
    awaitReason,
    awaitFrom,
    decisions,
  } = input;
  const enter = step(input.enterName ?? `await-${from}`, {
    from,
    to: awaiting,
    needs: [answer(role, shape, ["Await"]), ...(input.guards ?? [])],
    then: [
      set(awaits, fromAnswer("cases")),
      set(awaitReason, fromAnswer("reason")),
      ...(awaitFrom === undefined ? [] : [set(awaitFrom, literal(from))]),
      ...(decisions === undefined ? [] : [recordDecisions(decisions)]),
      ...(input.extraThen ?? []),
    ],
    bound: input.bound,
    guide: input.guide ?? DEFAULT_AWAIT_GUIDE,
  });
  if (input.includeReturn === false) return [enter];
  const ret = step(input.returnName ?? `awaited-${from}`, {
    from: awaiting,
    to: from,
    needs: [
      casesEnded({ field: awaits }),
      ...(awaitFrom === undefined
        ? []
        : [compareString({ left: awaitFrom, op: "eq", right: from })]),
    ],
    then: [set(awaits, literal([]))],
  });
  return [enter, ret];
}
