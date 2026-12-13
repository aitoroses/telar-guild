import type { CaseRef } from "telar/spec";
import type { StdBrief, StdTypedRef } from "telar/std";

export type DecisionClass = "decide-as-user" | "money" | "credentials" | "people" | "irreversible";

export type SetPriorityOp = {
  readonly _tag: "SetPriority";
  readonly project: string;
  readonly level: "low" | "normal" | "high";
};
export type ScheduleWindowOp = {
  readonly _tag: "ScheduleWindow";
  readonly project: string;
  readonly window: "now" | "next" | "later";
};
export type AcceptScopeOp = {
  readonly _tag: "AcceptScope";
  readonly project: string;
  readonly scopeId: string;
};
export type NonReservedOperation = SetPriorityOp | ScheduleWindowOp | AcceptScopeOp;

export type ApproveSpendOp = {
  readonly _tag: "ApproveSpend";
  readonly budgetRef: string;
  readonly maxUsd: number;
};
export type GrantCredentialOp = {
  readonly _tag: "GrantCredential";
  readonly secretRef: string;
  readonly target: string;
};
export type SendExternalMessageOp = {
  readonly _tag: "SendExternalMessage";
  readonly recipientRef: string;
  readonly channel: string;
};
export type RemoveContractOp = {
  readonly _tag: "RemoveContract";
  readonly contractRef: string;
};

export type PendingOperation =
  | NonReservedOperation
  | ApproveSpendOp
  | GrantCredentialOp
  | SendExternalMessageOp
  | RemoveContractOp;

export type OperationClassOf<Op extends PendingOperation> = Op extends NonReservedOperation
  ? "decide-as-user"
  : Op extends ApproveSpendOp
    ? "money"
    : Op extends GrantCredentialOp
      ? "credentials"
      : Op extends SendExternalMessageOp
        ? "people"
        : Op extends RemoveContractOp
          ? "irreversible"
          : never;

export function operationClass(op: PendingOperation): DecisionClass {
  switch (op["_tag"]) {
    case "SetPriority":
    case "ScheduleWindow":
    case "AcceptScope":
      return "decide-as-user";
    case "ApproveSpend":
      return "money";
    case "GrantCredential":
      return "credentials";
    case "SendExternalMessage":
      return "people";
    case "RemoveContract":
      return "irreversible";
    default: {
      const exhaustive: never = op;
      return exhaustive;
    }
  }
}

export type DecisionOutcome = "approve" | "reject";

// A decision's id is `<answer fact id>#<index>`: derived from the trail, never stored.
export type Decision = {
  readonly decision: string;
  readonly why: string;
  readonly evidence: readonly StdTypedRef[];
  readonly supersedes?: string;
};

// One record per answer that carries decisions, appended to the case where it was answered.
// A withdrawn split part and the closed outcome that delivered it (ADR 0131).
export type PartReplacement = {
  readonly part: CaseRef;
  readonly by: CaseRef;
};

export type DecisionRecord = {
  readonly fact: string;
  readonly role: string;
  readonly decisions: readonly Decision[];
  readonly operation?: PendingOperation;
  readonly outcome?: DecisionOutcome;
  readonly class?: DecisionClass;
  readonly replacement?: PartReplacement;
};

type Decisions = readonly [Decision, ...Decision[]];

export type TalkingAnswer =
  | {
      readonly _tag: "Prioritize";
      readonly target: string;
      readonly position: "first" | "before" | "clear";
      readonly before?: string;
      readonly reason: string;
    }
  | {
      readonly _tag: "OrderPart";
      readonly specRef: string;
      readonly project: string;
      readonly title: string;
      readonly doneWhen: string;
      readonly subtraction: string;
      readonly decisions: readonly Decision[];
    }
  | {
      readonly _tag: "Note";
      readonly understood: string;
      readonly openQuestions?: readonly string[];
    }
  | { readonly _tag: "Hold"; readonly understood: string; readonly after: readonly CaseRef[] }
  | { readonly _tag: "Reply"; readonly summary: string; readonly understood: string }
  | {
      readonly _tag: "Order";
      readonly project: string;
      readonly title: string;
      readonly doneWhen: string;
      readonly subtraction: string;
      readonly decisions: readonly Decision[];
    }
  | {
      readonly _tag: "Delegate";
      readonly targetInstance: string;
      readonly targetCase: string;
      readonly title: string;
      readonly summary: string;
    }
  | {
      readonly _tag: "ProposeGatePromotion";
      readonly project: string;
      readonly check: string;
      readonly title: string;
      readonly rationale: string;
    }
  | {
      readonly _tag: "AskNonReserved";
      readonly brief: StdBrief;
      readonly operation: NonReservedOperation;
    }
  | { readonly _tag: "AskSpend"; readonly brief: StdBrief; readonly operation: ApproveSpendOp }
  | {
      readonly _tag: "AskCredential";
      readonly brief: StdBrief;
      readonly operation: GrantCredentialOp;
    }
  | {
      readonly _tag: "AskExternalMessage";
      readonly brief: StdBrief;
      readonly operation: SendExternalMessageOp;
    }
  | {
      readonly _tag: "AskIrreversible";
      readonly brief: StdBrief;
      readonly operation: RemoveContractOp;
    }
  | {
      readonly _tag: "DecideNonReserved";
      readonly operation: NonReservedOperation;
      readonly outcome: DecisionOutcome;
      readonly decisions: Decisions;
    }
  | {
      readonly _tag: "DecideSpend";
      readonly operation: ApproveSpendOp;
      readonly outcome: DecisionOutcome;
      readonly decisions: Decisions;
    }
  | {
      readonly _tag: "DecideCredential";
      readonly operation: GrantCredentialOp;
      readonly outcome: DecisionOutcome;
      readonly decisions: Decisions;
    }
  | {
      readonly _tag: "DecideExternalMessage";
      readonly operation: SendExternalMessageOp;
      readonly outcome: DecisionOutcome;
      readonly decisions: Decisions;
    }
  | {
      readonly _tag: "DecideIrreversible";
      readonly operation: RemoveContractOp;
      readonly outcome: DecisionOutcome;
      readonly decisions: Decisions;
    }
  | { readonly _tag: "CloseRequest"; readonly summary: string };

export type DelegationAnswer =
  | { readonly _tag: "ResumeTracking" }
  | { readonly _tag: "CloseDelegation"; readonly resolution: string };

export type GatePromotionAnswer =
  | { readonly _tag: "Promote"; readonly decisions: Decisions }
  | {
      readonly _tag: "KeepAdvisory";
      readonly reason: string;
      readonly decisions: readonly Decision[];
    };

export type UserReply = { readonly _tag: "UserReply"; readonly reply: string };
export type ResolveDecision = {
  readonly _tag: "ResolveDecision";
  readonly outcome: DecisionOutcome;
  readonly decisions: Decisions;
};
export type WaitingOnYouAnswer = UserReply | ResolveDecision;

export type ReopenRequest = { readonly _tag: "Reopen"; readonly reason: string };

export type BoundResolution =
  | { readonly _tag: "Hold"; readonly rationale: string }
  | { readonly _tag: "Abort"; readonly reason: string };

export type LeadEscalation = {
  readonly _tag: "LeadEscalation";
  readonly question: string;
  readonly context: string;
};
