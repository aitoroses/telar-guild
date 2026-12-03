import {
  answer,
  bound,
  check,
  checkFailed,
  contract,
  engine,
  fields,
  fromAnswer,
  guide,
  literal,
  protocol,
  set,
  step,
  t,
  type AnyProtocol,
  type AnyUnionType,
  type Check,
  type CheckObserveDecl,
  type Contract,
  type StructContract,
  type TypeDef,
} from "telar/spec";
import type { DelegationAnswer } from "../../messages/index.ts";
import { chiefOfStaff, user } from "./roles.ts";

export const DELEGATION_PROTOCOL_NAME = "delegation";
export const INSTANCE_CASE_CHECK_ID = "instance.case";

const DELEGATION_FAIL_STATES: readonly [string, ...string[]] = ["escalated", "waiting-on-you"];
const nonEmpty: TypeDef<string> = t.string({ nonEmpty: true });
const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });

type InstanceCaseCheckFields = {
  readonly instance: TypeDef<string>;
  readonly case: TypeDef<string>;
  readonly failStates: TypeDef<readonly string[]>;
};

const instanceCaseInput: StructContract<"instance-case-check", InstanceCaseCheckFields> = contract(
  "instance-case-check",
  {
    instance: nonEmpty,
    case: nonEmpty,
    failStates: t.array(nonEmpty),
  },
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
  }),
);

const delegationData = fields({
  targetInstance: nonEmpty,
  targetCase: nonEmpty,
  title: nonEmpty,
  summary: nonEmpty,
  resolution: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
});

export interface DelegationProtocolOptions {
  readonly instanceCaseObserve?: CheckObserveDecl;
}

export function delegationProtocol(options?: DelegationProtocolOptions): AnyProtocol {
  const instanceCase: Check<typeof INSTANCE_CASE_CHECK_ID, typeof instanceCaseInput> = check(
    INSTANCE_CASE_CHECK_ID,
    {
      input: instanceCaseInput,
      ...(options?.instanceCaseObserve !== undefined
        ? { observe: options.instanceCaseObserve }
        : {}),
      guide: guide`Observe ${instanceCaseInput.fields.instance}/${instanceCaseInput.fields.case} until it closes or enters an attention state.`,
    },
  );
  const targetCheck = instanceCase({
    instance: delegationData.targetInstance,
    case: delegationData.targetCase,
    failStates: literal(DELEGATION_FAIL_STATES),
  });
  const resumeBound = bound("resume-tracking", { max: 5, onLimit: chiefOfStaff });

  return protocol(DELEGATION_PROTOCOL_NAME, {
    states: ["tracking", "attention", "done"],
    start: "tracking",
    final: ["done"],
    data: delegationData,
    guide: guide`Tracks a delegated case in another registered telar instance and wakes the chief of staff when it finishes or needs attention.`,
    steps: [
      step("delegation-completed", {
        from: "tracking",
        to: "done",
        needs: [targetCheck],
      }),
      step("delegation-needs-attention", {
        from: "tracking",
        to: "attention",
        needs: [checkFailed(targetCheck)],
      }),
      step("resume-tracking", {
        from: "attention",
        to: "tracking",
        needs: [answer([user, chiefOfStaff], delegationAnswer, ["ResumeTracking"])],
        bound: resumeBound,
      }),
      step("close-delegation", {
        from: "tracking",
        to: "done",
        optional: true,
        needs: [answer([user, chiefOfStaff], delegationAnswer, ["CloseDelegation"])],
        then: [set(delegationData.resolution, fromAnswer("resolution"))],
      }),
      step("close-delegation-attention", {
        from: "attention",
        to: "done",
        needs: [answer([user, chiefOfStaff], delegationAnswer, ["CloseDelegation"])],
        then: [set(delegationData.resolution, fromAnswer("resolution"))],
      }),
    ],
  });
}
