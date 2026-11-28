import * as Schema from "effect/Schema";
import { BriefSchema, NO_ACK, personText, type PersonText, type StdBrief } from "./brief.ts";
import { defineMessageKind, type MessageKindDef } from "./template.ts";

const NE = Schema.NonEmptyString;
const opt = Schema.optionalKey;
const tag = Schema.TaggedStruct;

export type DecisionClass = "decide-as-user" | "money" | "credentials" | "people" | "irreversible";

export const DecisionClassSchema: Schema.Codec<DecisionClass> = Schema.Literals([
  "decide-as-user",
  "money",
  "credentials",
  "people",
  "irreversible",
]);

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

export const NonReservedOperationSchema: Schema.Codec<NonReservedOperation> = Schema.Union([
  tag("SetPriority", { project: NE, level: Schema.Literals(["low", "normal", "high"]) }),
  tag("ScheduleWindow", { project: NE, window: Schema.Literals(["now", "next", "later"]) }),
  tag("AcceptScope", { project: NE, scopeId: NE }),
]);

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

export const ApproveSpendOpSchema: Schema.Codec<ApproveSpendOp> = tag("ApproveSpend", {
  budgetRef: NE,
  maxUsd: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0))),
});
export const GrantCredentialOpSchema: Schema.Codec<GrantCredentialOp> = tag("GrantCredential", {
  secretRef: NE,
  target: NE,
});
export const SendExternalMessageOpSchema: Schema.Codec<SendExternalMessageOp> = tag(
  "SendExternalMessage",
  {
    recipientRef: NE,
    channel: NE,
  },
);
export const RemoveContractOpSchema: Schema.Codec<RemoveContractOp> = tag("RemoveContract", {
  contractRef: NE,
});

export type PendingOperation =
  | NonReservedOperation
  | ApproveSpendOp
  | GrantCredentialOp
  | SendExternalMessageOp
  | RemoveContractOp;

export const PendingOperationSchema: Schema.Codec<PendingOperation> = Schema.Union([
  NonReservedOperationSchema,
  ApproveSpendOpSchema,
  GrantCredentialOpSchema,
  SendExternalMessageOpSchema,
  RemoveContractOpSchema,
]);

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
export const DecisionOutcomeSchema: Schema.Codec<DecisionOutcome> = Schema.Literals([
  "approve",
  "reject",
]);

export interface RecordedDecision {
  readonly operation: PendingOperation;
  readonly outcome: DecisionOutcome;
  readonly rationale: string;
  readonly class: DecisionClass;
}

export const RecordedDecisionSchema: Schema.Codec<RecordedDecision> = Schema.Struct({
  operation: PendingOperationSchema,
  outcome: DecisionOutcomeSchema,
  rationale: NE,
  class: DecisionClassSchema,
});

export type TalkingAnswer =
  | {
      readonly _tag: "Note";
      readonly understood: string;
      readonly openQuestions?: readonly string[];
    }
  | { readonly _tag: "Reply"; readonly summary: string; readonly understood: string }
  | {
      readonly _tag: "Order";
      readonly project: string;
      readonly title: string;
      readonly doneWhen: string;
      readonly subtraction?: PersonText;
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
      readonly rationale: string;
    }
  | {
      readonly _tag: "DecideSpend";
      readonly operation: ApproveSpendOp;
      readonly outcome: DecisionOutcome;
      readonly rationale: string;
    }
  | {
      readonly _tag: "DecideCredential";
      readonly operation: GrantCredentialOp;
      readonly outcome: DecisionOutcome;
      readonly rationale: string;
    }
  | {
      readonly _tag: "DecideExternalMessage";
      readonly operation: SendExternalMessageOp;
      readonly outcome: DecisionOutcome;
      readonly rationale: string;
    }
  | {
      readonly _tag: "DecideIrreversible";
      readonly operation: RemoveContractOp;
      readonly outcome: DecisionOutcome;
      readonly rationale: string;
    }
  | { readonly _tag: "CloseRequest"; readonly reason: string };

export const TalkingAnswerSchema: Schema.Decoder<TalkingAnswer> = Schema.Union([
  tag("Note", { understood: NE, openQuestions: opt(Schema.Array(NE)) }),
  tag("Reply", { summary: NE, understood: NE }),
  tag("Order", {
    project: NE,
    title: NE,
    doneWhen: NE,
    subtraction: opt(personText(280, "What this outcome removes or simplifies")),
  }),
  tag("AskNonReserved", { brief: BriefSchema, operation: NonReservedOperationSchema }),
  tag("AskSpend", { brief: BriefSchema, operation: ApproveSpendOpSchema }),
  tag("AskCredential", { brief: BriefSchema, operation: GrantCredentialOpSchema }),
  tag("AskExternalMessage", { brief: BriefSchema, operation: SendExternalMessageOpSchema }),
  tag("AskIrreversible", { brief: BriefSchema, operation: RemoveContractOpSchema }),
  tag("DecideNonReserved", {
    operation: NonReservedOperationSchema,
    outcome: DecisionOutcomeSchema,
    rationale: NE,
  }),
  tag("DecideSpend", {
    operation: ApproveSpendOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: NE,
  }),
  tag("DecideCredential", {
    operation: GrantCredentialOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: NE,
  }),
  tag("DecideExternalMessage", {
    operation: SendExternalMessageOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: NE,
  }),
  tag("DecideIrreversible", {
    operation: RemoveContractOpSchema,
    outcome: DecisionOutcomeSchema,
    rationale: NE,
  }),
  tag("CloseRequest", { reason: NE }),
]);

export type UserReply = { readonly _tag: "UserReply"; readonly reply: string };
export type ResolveDecision = {
  readonly _tag: "ResolveDecision";
  readonly outcome: DecisionOutcome;
  readonly rationale: string;
};
export type WaitingOnYouAnswer = UserReply | ResolveDecision;

export const WaitingOnYouAnswerSchema: Schema.Codec<WaitingOnYouAnswer> = Schema.Union([
  tag("UserReply", { reply: NE }),
  tag("ResolveDecision", { outcome: DecisionOutcomeSchema, rationale: NE }),
]);

export type ReopenRequest = { readonly _tag: "Reopen"; readonly reason: string };
export const ReopenRequestSchema: Schema.Codec<ReopenRequest> = tag("Reopen", { reason: NE });

export type BoundResolution =
  | { readonly _tag: "Hold"; readonly rationale: string }
  | { readonly _tag: "Abort"; readonly reason: string };

export const BoundResolutionSchema: Schema.Codec<BoundResolution> = Schema.Union([
  tag("Hold", { rationale: NE }),
  tag("Abort", { reason: NE }),
]);

export type OutcomeResult = { readonly _tag: "OutcomeResult"; readonly summary: string };
export type LeadEscalation = {
  readonly _tag: "LeadEscalation";
  readonly title: string;
  readonly doneWhen: string;
  readonly area: string;
  readonly question: string;
};
export type OutcomeAnswer = OutcomeResult | LeadEscalation;

export const OutcomeAnswerSchema: Schema.Codec<OutcomeAnswer> = Schema.Union([
  tag("OutcomeResult", { summary: NE }),
  tag("LeadEscalation", { title: NE, doneWhen: NE, area: NE, question: NE }),
]);

export interface AskBriefPayload {
  readonly brief: StdBrief;
}

export const AskBriefPayloadSchema: Schema.Decoder<AskBriefPayload> = Schema.Struct({
  brief: BriefSchema,
});

export const AskBriefMessageKind: MessageKindDef<AskBriefPayload> = defineMessageKind({
  name: "ask-brief",
  payloadSchema: AskBriefPayloadSchema,
  template: "{{brief}}",
  ack: NO_ACK,
});
