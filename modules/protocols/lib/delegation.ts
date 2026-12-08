// oxfmt-ignore
import {
  EvaluatorError, answer, bound, check, checkFailed, contract, defineEvaluator, emit, engine,
  fields, fromAnswer, guide, literal, protocol, set, step, t, type AnyProtocol, type AnyUnionType,
  type Check, type CheckObserveDecl, type Contract, type Evaluator, type StructContract, type TypeDef,
} from "telar/spec";
import { DelegationCompletedMessageKind, type DelegationAnswer } from "../../messages/index.ts";
import { awaitFields, awaitSteps, awaitVariant } from "./await.ts";
import { chiefOfStaff, user } from "./roles.ts";
import type { Turn } from "./turns.ts";
import { delegationUpcaster } from "./upcasters.ts";

export const DELEGATION_PROTOCOL_NAME = "delegation";
export const INSTANCE_CASE_CHECK_ID = "instance.case";
export const DELEGATION_TARGET_CHECK_ID = "guild.delegation-target";
export const DELEGATION_TARGET_EVALUATOR_ID = "guild/evaluator/delegation-target/1";

const INSTANCE_NAME_RE = /^[a-z][a-z0-9-]*$/;
const CASE_ID_RE = /^c-[0-9]+$/;
const FAIL_STATES: readonly [string, ...string[]] = ["escalated", "waiting-on-you"];
const nonEmpty: TypeDef<string> = t.string({ nonEmpty: true });
const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });

type TargetFields = {
  readonly targetInstance: TypeDef<string>;
  readonly targetCase: TypeDef<string>;
};
const targetInput: StructContract<"delegation-target-check", TargetFields> = contract(
  "delegation-target-check",
  { targetInstance: nonEmpty, targetCase: nonEmpty },
);

export const delegationTargetEvaluator: Evaluator<typeof DELEGATION_TARGET_EVALUATOR_ID> =
  defineEvaluator({
    id: DELEGATION_TARGET_EVALUATOR_ID,
    evaluate(args) {
      const inst = args["targetInstance"];
      const cid = args["targetCase"];
      if (typeof inst !== "string" || typeof cid !== "string") {
        throw new EvaluatorError(
          "INVALID_INPUT",
          "delegation-target requires string targetInstance and targetCase",
        );
      }
      return { holds: INSTANCE_NAME_RE.test(inst) && CASE_ID_RE.test(cid) };
    },
  });

export const delegationTargetValid: Check<typeof DELEGATION_TARGET_CHECK_ID, typeof targetInput> =
  check(DELEGATION_TARGET_CHECK_ID, {
    input: targetInput,
    evaluator: DELEGATION_TARGET_EVALUATOR_ID,
    guide: guide`Validate ${targetInput.fields.targetInstance} (^[a-z][a-z0-9-]*$) and ${targetInput.fields.targetCase} (^c-[0-9]+$) before opening a delegation tracker.`,
  });

type InstanceCaseFields = {
  readonly instance: TypeDef<string>;
  readonly case: TypeDef<string>;
  readonly failStates: TypeDef<readonly string[]>;
};
const instanceCaseInput: StructContract<"instance-case-check", InstanceCaseFields> = contract(
  "instance-case-check",
  { instance: nonEmpty, case: nonEmpty, failStates: t.array(nonEmpty) },
);

export const delegationAnswer: Contract<
  "delegation-answer",
  AnyUnionType,
  DelegationAnswer,
  DelegationAnswer["_tag"]
> = contract(
  "delegation-answer",
  t.union({
    ResumeTracking: t.struct(
      {},
      {
        description:
          "Resume observing the remote case after handling the escalation or waiting-on-you brief",
        audience: "agent",
      },
    ),
    CloseDelegation: {
      resolution: agentText("Final outcome or rationale closing this delegation"),
    },
    Await: awaitVariant(
      "Case ids this delegation waits on; it is owed again when every one has ended",
    ),
  }),
);

const data = fields({
  targetInstance: nonEmpty,
  targetCase: nonEmpty,
  title: nonEmpty,
  summary: nonEmpty,
  resolution: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
  ...awaitFields,
});

/** The host moves tracking on the target's case; attention waits on the chief of staff or the User; awaiting owes nothing (ADR 0103, ADR 0108). */
export const DELEGATION_TURNS: Readonly<Record<string, Turn>> = {
  tracking: "system",
  attention: ["user", "chief-of-staff"],
  awaiting: "system",
};

export interface DelegationProtocolOptions {
  readonly instanceCaseObserve?: CheckObserveDecl;
}

// oxfmt-ignore
export function delegationProtocol(options?: DelegationProtocolOptions): AnyProtocol {
  const instanceCase: Check<typeof INSTANCE_CASE_CHECK_ID, typeof instanceCaseInput> = check(
    INSTANCE_CASE_CHECK_ID,
    {
      input: instanceCaseInput,
      ...(options?.instanceCaseObserve !== undefined ? { observe: options.instanceCaseObserve } : {}),
      guide: guide`Observe ${instanceCaseInput.fields.instance}/${instanceCaseInput.fields.case} until it closes or enters an attention state.`,
    },
  );
  const targetCheck = instanceCase({ instance: data.targetInstance, case: data.targetCase, failStates: literal(FAIL_STATES) });
  const closeNeeds = [answer([user, chiefOfStaff], delegationAnswer, ["CloseDelegation"])];
  const setResolution = [set(data.resolution, fromAnswer("resolution"))];

  return protocol(DELEGATION_PROTOCOL_NAME, {
    states: ["tracking", "attention", "awaiting", "done"],
    start: "tracking",
    final: ["done"],
    upcaster: delegationUpcaster.id,
    data,
    guide: guide`Tracks a delegated case in another registered telar instance and wakes the chief of staff when it finishes or needs attention.`,
    steps: [
      step("delegation-completed", {
        from: "tracking", to: "done", needs: [targetCheck],
        then: [emit(DelegationCompletedMessageKind, {
          to: chiefOfStaff,
          payload: { targetInstance: data.targetInstance, targetCase: data.targetCase, title: data.title, summary: data.summary },
        })],
      }),
      step("delegation-needs-attention", { from: "tracking", to: "attention", needs: [checkFailed(targetCheck)] }),
      step("resume-tracking", {
        from: "attention", to: "tracking",
        needs: [answer([user, chiefOfStaff], delegationAnswer, ["ResumeTracking"])],
        bound: bound("resume-tracking", { max: 5, onLimit: chiefOfStaff }),
      }),
      ...awaitSteps({
        from: "attention", awaiting: "awaiting", role: [user, chiefOfStaff], contract: delegationAnswer,
        awaits: data.awaits, awaitReason: data.awaitReason,
        bound: bound("awaits", { max: 10, onLimit: chiefOfStaff }),
        enterName: "await", returnName: "awaited",
      }),
      step("close-delegation", { from: "tracking", to: "done", optional: true, needs: closeNeeds, then: setResolution }),
      step("close-delegation-attention", { from: "attention", to: "done", needs: closeNeeds, then: setResolution }),
      step("close-delegation-awaiting", {
        from: "awaiting", to: "done", optional: true, needs: closeNeeds,
        then: [...setResolution, set(data.awaits, literal([]))],
        guide: guide`Close an awaiting delegation whose awaited case can never end.`,
      }),
    ],
  });
}
