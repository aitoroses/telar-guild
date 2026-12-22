import type { DeliveryBudget } from "../../config/index.ts";
import type { CaseRef } from "telar/spec";
import type { StdTypedRef } from "telar/std";
import type { Decision, LeadEscalation, PartReplacement } from "./kinds.ts";
import type { Head } from "./refs.ts";

export type ChangedLines = number;
export type ChangeKind = "move" | "same-shape" | "new-shape";
export type ReadingScope = "full" | "verifier-and-reviewer" | "reviewer";
export type EscalationOrigin =
  | "none"
  | "shaped"
  | "building"
  | "result-sizing"
  | "size-refused"
  | "reading"
  | "ci-failed"
  | "merging"
  | "merge-requested"
  | "stack-ci-failed"
  | "main-failed"
  | "release-waiting"
  | "release-blocked";

export interface BlockingFinding extends Finding {
  readonly kind: "contract-violation" | "regression";
  readonly basis: string;
  readonly impact: string;
}

export interface Finding {
  readonly kind?: "contract-violation" | "regression" | "improvement";
  readonly basis?: string;
  readonly impact?: string;
  readonly title: string;
  readonly detail: string;
  readonly evidence: readonly StdTypedRef[];
}

export type TestFindingKind = "duplicate" | "forbidden-state" | "padding";

export interface TestFinding {
  readonly test: StdTypedRef;
  readonly kind: TestFindingKind;
  readonly reason: string;
}

export interface ProofCheck {
  readonly title: string;
  readonly setup: string;
  readonly command: string;
  readonly expected: string;
  readonly reply?: string;
}

export interface ProofScenario extends StdTypedRef {
  readonly reply?: string;
}

export interface ProofFinding {
  readonly proof: string;
  readonly order: string;
  readonly detail: string;
}

export type ConsultOption = {
  readonly label: string;
  readonly detail: string;
};

/** One question a seat asks in its Ask. */
export type ConsultQuestion = {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly ConsultOption[];
  readonly multiSelect: boolean;
};

/** A case-bound seat's question, its own answer: it opens a consult on its case. */
export type Ask = {
  readonly _tag: "Ask";
  readonly questions: readonly [ConsultQuestion, ...ConsultQuestion[]];
};

/** The asker settled its question itself, so its case stops waiting on the consult. */
export type Withdraw = {
  readonly _tag: "Withdraw";
  readonly resolution: string;
};

export type ProofWritten =
  | {
      readonly _tag: "Written";
      readonly scenarios: readonly [ProofScenario, ...ProofScenario[]];
      readonly checks: readonly [ProofCheck, ...ProofCheck[]];
    }
  | Ask
  | Withdraw;

export interface PriorResolution {
  readonly title: string;
  readonly status: "fixed" | "still-open";
  readonly note: string;
}

export type ShapeReading =
  | { readonly _tag: "Ready"; readonly findings: readonly Finding[] }
  | {
      readonly _tag: "Reopen";
      readonly findings: readonly [BlockingFinding, ...BlockingFinding[]];
    };

export type ProofReading =
  | {
      readonly _tag: "Ready";
      readonly findings: readonly Finding[];
      readonly ran: readonly [StdTypedRef, ...StdTypedRef[]];
    }
  | {
      readonly _tag: "Reopen";
      readonly findings: readonly [BlockingFinding, ...BlockingFinding[]];
      readonly ran: readonly [StdTypedRef, ...StdTypedRef[]];
    }
  | Ask
  | Withdraw;

export type BreakReading =
  | {
      readonly _tag: "Ready";
      readonly findings: readonly Finding[];
      readonly testFindings: readonly TestFinding[];
      readonly priorResolutions: readonly PriorResolution[];
    }
  | {
      readonly _tag: "Reopen";
      readonly findings: readonly [BlockingFinding, ...BlockingFinding[]];
      readonly testFindings: readonly TestFinding[];
      readonly priorResolutions: readonly PriorResolution[];
    }
  | Ask
  | Withdraw;

export interface DesignPlanItem {
  readonly title: string;
  readonly estLines: ChangedLines;
}

export interface SizeReference {
  readonly pr: StdTypedRef;
  readonly prodLines: ChangedLines;
  readonly sameKind: string;
}

export type OutcomeDesign = {
  readonly _tag: "Design";
  readonly summary: string;
  readonly removes: string;
  readonly plan: readonly [DesignPlanItem, ...DesignPlanItem[]];
  readonly estimatedLines: ChangedLines;
  readonly sizeReference: SizeReference;
  readonly changeKind: ChangeKind;
  readonly invariants: readonly [string, ...string[]];
  readonly outOfScope: readonly string[];
  readonly decisions: readonly Decision[];
};

export interface RealStartCheck {
  readonly command: string;
  readonly result: string;
}

export type OutcomeBuildResult =
  | {
      readonly _tag: "CannotBuild";
      readonly question: string;
      readonly decisions: readonly [Decision, ...Decision[]];
    }
  | {
      readonly _tag: "Built";
      readonly repo: string;
      readonly head: Head;
      readonly prodChangedLines: ChangedLines;
      readonly totalChangedLines: ChangedLines;
      readonly removedLines: ChangedLines;
      readonly realStartCheck: RealStartCheck;
      readonly decisions: readonly Decision[];
    }
  | {
      readonly _tag: "AlreadyMet";
      readonly repo: string;
      readonly head: Head;
      readonly metBy: StdTypedRef;
    }
  | Ask
  | Withdraw;

type Decisions = readonly Decision[];

export type LeadAnswer =
  | { readonly _tag: "Accept"; readonly decisions: Decisions }
  | {
      readonly _tag: "ReopenDesign";
      readonly findings: readonly [BlockingFinding, ...BlockingFinding[]];
      readonly decisions: readonly [Decision, ...Decision[]];
    }
  | {
      readonly _tag: "Reopen";
      readonly findings: readonly [BlockingFinding, ...BlockingFinding[]];
      readonly recheck: ReadingScope;
      readonly decisions: Decisions;
    }
  | {
      readonly _tag: "Reprove";
      readonly findings: readonly [ProofFinding, ...ProofFinding[]];
      readonly decisions: Decisions;
    }
  | { readonly _tag: "DisputeBlocker"; readonly question: string }
  | { readonly _tag: "LoopEscalation"; readonly question: string }
  | { readonly _tag: "Stop"; readonly question: string }
  | {
      readonly _tag: "Go";
      readonly budget?: DeliveryBudget;
      readonly decisions: readonly [Decision, ...Decision[]];
    }
  | { readonly _tag: "Merge"; readonly decisions: Decisions }
  | {
      readonly _tag: "ReconcileStack";
      readonly finalHead: Head;
      readonly squash: Head;
      readonly decisions: readonly [Decision, ...Decision[]];
    }
  | {
      readonly _tag: "CancelReconcileStack";
      readonly reason: string;
      readonly decisions: Decisions;
    }
  | { readonly _tag: "Decide"; readonly decisions: readonly [Decision, ...Decision[]] }
  | { readonly _tag: "RetryCi"; readonly after: string }
  | { readonly _tag: "RetryRelease"; readonly decisions: Decisions }
  | { readonly _tag: "EndAtReleased"; readonly reason: string; readonly decisions: Decisions }
  | { readonly _tag: "Close"; readonly prune: string }
  | {
      readonly _tag: "CloseDespiteRegression";
      readonly measure: string;
      readonly reason: string;
    }
  | { readonly _tag: "RetrySeen" }
  | {
      readonly _tag: "SplitPart";
      readonly title: string;
      readonly doneWhen: string;
      readonly after: readonly CaseRef[];
      readonly decisions: Decisions;
    }
  | { readonly _tag: "SplitDone" }
  | {
      readonly _tag: "ReplacePart";
      readonly replacement: PartReplacement;
      readonly decisions: readonly [Decision, ...Decision[]];
    }
  | { readonly _tag: "AbandonParts"; readonly reason: string }
  | LeadEscalation;

export type EscalationResolutionAnswer =
  | {
      readonly _tag: "AcceptWithWaiver";
      readonly waivedFindings: readonly [Finding, ...Finding[]];
      readonly followUp: string;
      readonly reason: string;
    }
  | {
      readonly _tag: "GrantExtraReopen";
      readonly findings: readonly [BlockingFinding, ...BlockingFinding[]];
      readonly recheck: ReadingScope;
    }
  | {
      readonly _tag: "GrantExtraDesignReopen";
      readonly findings: readonly [BlockingFinding, ...BlockingFinding[]];
    }
  | { readonly _tag: "GrantExtraCiRetry"; readonly after: string }
  | {
      readonly _tag: "GrantExtraStackReconcile";
      readonly finalHead: Head;
      readonly squash: Head;
      readonly decisions: readonly [Decision, ...Decision[]];
    }
  | { readonly _tag: "EndEscalation"; readonly reason: string };

/** The owner's answer to one question: chosen option labels, free text, or both. */
export interface ConsultQuestionAnswer {
  readonly questionId: string;
  readonly choice?: readonly string[];
  readonly text?: string;
}

export type ConsultAnswer =
  | {
      readonly _tag: "Answer";
      readonly answers: readonly [ConsultQuestionAnswer, ...ConsultQuestionAnswer[]];
      readonly decisions: Decisions;
    }
  | { readonly _tag: "Forward"; readonly decisions: Decisions }
  | { readonly _tag: "Close"; readonly reason: string; readonly decisions: Decisions };
