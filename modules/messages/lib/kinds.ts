import * as Schema from "effect/Schema";
import { HOUR_MS, defaultMissPolicy, durationMs } from "./ack.ts";
import { BriefSchema, ENGINEERING_TEXT_MAX, engineeringText, type StdBrief } from "./brief.ts";
import { defineMessageKind, type MessageKindDef } from "./template.ts";

const NE = Schema.NonEmptyString;
const opt = Schema.optionalKey;
const tag = Schema.TaggedStruct;
const agentText = (description: string, examples?: readonly string[]) =>
  NE.pipe(
    Schema.annotate({
      description,
      telarAudience: "agent",
      ...(examples !== undefined ? { examples } : {}),
    }),
  );

export type DecisionClass = "decide-as-user" | "money" | "credentials" | "people" | "irreversible";

export const DecisionClassSchema: Schema.Codec<DecisionClass> = Schema.Literals([
  "decide-as-user",
  "money",
  "credentials",
  "people",
  "irreversible",
]).pipe(
  Schema.annotate({
    description: "Authorization class governing this decision",
    telarAudience: "agent",
  }),
);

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
  tag("SetPriority", {
    project: agentText("Target project id", ["beta"]),
    level: Schema.Literals(["low", "normal", "high"]).pipe(
      Schema.annotate({ description: "New priority level", telarAudience: "agent" }),
    ),
  }),
  tag("ScheduleWindow", {
    project: agentText("Target project id", ["beta"]),
    window: Schema.Literals(["now", "next", "later"]).pipe(
      Schema.annotate({ description: "Scheduling window", telarAudience: "agent" }),
    ),
  }),
  tag("AcceptScope", {
    project: agentText("Target project id", ["beta"]),
    scopeId: agentText("Scope identifier to accept", ["v2"]),
  }),
]).pipe(
  Schema.annotate({
    description: "Non-reserved operation delegable when the User is away",
    telarAudience: "agent",
  }),
);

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
  budgetRef: agentText("Budget reference to charge", ["infra-q4"]),
  maxUsd: Schema.Finite.pipe(
    Schema.check(Schema.isGreaterThan(0)),
    Schema.annotate({
      description: "Maximum spend authorized in USD",
      telarAudience: "agent",
      examples: [500],
    }),
  ),
}).pipe(
  Schema.annotate({ description: "Reserved money spend authorization", telarAudience: "agent" }),
);
export const GrantCredentialOpSchema: Schema.Codec<GrantCredentialOp> = tag("GrantCredential", {
  secretRef: agentText("Secret reference to grant", ["env:PROD_KEY"]),
  target: agentText("Target system receiving the credential", ["ci"]),
}).pipe(Schema.annotate({ description: "Reserved credential grant", telarAudience: "agent" }));
export const SendExternalMessageOpSchema: Schema.Codec<SendExternalMessageOp> = tag(
  "SendExternalMessage",
  {
    recipientRef: agentText("External recipient reference", ["ext:partner"]),
    channel: agentText("Delivery channel for the external message", ["email"]),
  },
).pipe(
  Schema.annotate({ description: "Reserved external message to people", telarAudience: "agent" }),
);
export const RemoveContractOpSchema: Schema.Codec<RemoveContractOp> = tag("RemoveContract", {
  contractRef: agentText("Irreversible contract or resource reference", ["ctr-9"]),
}).pipe(Schema.annotate({ description: "Reserved irreversible removal", telarAudience: "agent" }));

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
]).pipe(
  Schema.annotate({
    description: "Whether the pending operation is approved or rejected",
    telarAudience: "agent",
  }),
);

export interface RecordedDecision {
  readonly operation: PendingOperation;
  readonly outcome: DecisionOutcome;
  readonly rationale: string;
  readonly class: DecisionClass;
}

export const RecordedDecisionSchema: Schema.Codec<RecordedDecision> = Schema.Struct({
  operation: PendingOperationSchema,
  outcome: DecisionOutcomeSchema,
  rationale: agentText("Why this decision was taken"),
  class: DecisionClassSchema,
}).pipe(
  Schema.annotate({ description: "Recorded authorization decision", telarAudience: "agent" }),
);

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
      readonly subtraction: string;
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

const ORDER_PROJECT = "Project id that owns this outcome";

export const orderProjectSchema = (ids: readonly [string, ...string[]]): Schema.Decoder<string> =>
  Schema.Literals(ids).pipe(
    Schema.annotate({ description: ORDER_PROJECT, telarAudience: "agent" }),
  );

export const talkingAnswerSchema = (
  project: Schema.Decoder<string> = agentText(ORDER_PROJECT, ["demo-app"]),
): Schema.Decoder<TalkingAnswer> =>
  Schema.Union([
    tag("Note", {
      understood: agentText("What the chief of staff understood from the conversation"),
      openQuestions: opt(
        Schema.Array(agentText("An open question still unresolved")).pipe(
          Schema.annotate({ description: "Remaining open questions", telarAudience: "agent" }),
        ),
      ),
    }),
    tag("Reply", {
      summary: agentText("Concise summary of the reply"),
      understood: agentText("What the chief of staff understood and records"),
    }),
    tag("Order", {
      project,
      title: agentText("Short outcome title"),
      doneWhen: agentText("Observable condition that closes the outcome"),
      subtraction: engineeringText(ENGINEERING_TEXT_MAX, "What this outcome removes or simplifies"),
    }),
    tag("AskNonReserved", { brief: BriefSchema, operation: NonReservedOperationSchema }),
    tag("AskSpend", { brief: BriefSchema, operation: ApproveSpendOpSchema }),
    tag("AskCredential", { brief: BriefSchema, operation: GrantCredentialOpSchema }),
    tag("AskExternalMessage", { brief: BriefSchema, operation: SendExternalMessageOpSchema }),
    tag("AskIrreversible", { brief: BriefSchema, operation: RemoveContractOpSchema }),
    tag("DecideNonReserved", {
      operation: NonReservedOperationSchema,
      outcome: DecisionOutcomeSchema,
      rationale: agentText("Why this non-reserved operation is approved or rejected"),
    }),
    tag("DecideSpend", {
      operation: ApproveSpendOpSchema,
      outcome: DecisionOutcomeSchema,
      rationale: agentText("Why this spend is approved or rejected"),
    }),
    tag("DecideCredential", {
      operation: GrantCredentialOpSchema,
      outcome: DecisionOutcomeSchema,
      rationale: agentText("Why this credential grant is approved or rejected"),
    }),
    tag("DecideExternalMessage", {
      operation: SendExternalMessageOpSchema,
      outcome: DecisionOutcomeSchema,
      rationale: agentText("Why this external message is approved or rejected"),
    }),
    tag("DecideIrreversible", {
      operation: RemoveContractOpSchema,
      outcome: DecisionOutcomeSchema,
      rationale: agentText("Why this irreversible action is approved or rejected"),
    }),
    tag("CloseRequest", { reason: agentText("Why the conversation is ready to close") }),
  ]);

export const TalkingAnswerSchema: Schema.Decoder<TalkingAnswer> = talkingAnswerSchema();

export type UserReply = { readonly _tag: "UserReply"; readonly reply: string };
export type ResolveDecision = {
  readonly _tag: "ResolveDecision";
  readonly outcome: DecisionOutcome;
  readonly rationale: string;
};
export type WaitingOnYouAnswer = UserReply | ResolveDecision;

export const WaitingOnYouAnswerSchema: Schema.Codec<WaitingOnYouAnswer> = Schema.Union([
  tag("UserReply", { reply: agentText("The User's reply to the pending question") }),
  tag("ResolveDecision", {
    outcome: DecisionOutcomeSchema,
    rationale: agentText("Reason for approving or rejecting the pending operation"),
  }),
]);

export type ReopenRequest = { readonly _tag: "Reopen"; readonly reason: string };
export const ReopenRequestSchema: Schema.Codec<ReopenRequest> = tag("Reopen", {
  reason: agentText("Why the closing conversation is reopened"),
});

export type BoundResolution =
  | { readonly _tag: "Hold"; readonly rationale: string }
  | { readonly _tag: "Abort"; readonly reason: string };

export const BoundResolutionSchema: Schema.Codec<BoundResolution> = Schema.Union([
  tag("Hold", { rationale: agentText("Why the case stays open after hitting its bound") }),
  tag("Abort", { reason: agentText("Why the case is aborted after hitting its bound") }),
]);

export type LeadEscalation = {
  readonly _tag: "LeadEscalation";
  readonly title: string;
  readonly doneWhen: string;
  readonly area: string;
  readonly question: string;
};

export const LeadEscalationSchema: Schema.Codec<LeadEscalation> = tag("LeadEscalation", {
  title: agentText("Title for the escalation conversation"),
  doneWhen: agentText("Condition that closes the escalation conversation"),
  area: agentText("Area id owning the escalation conversation"),
  question: agentText("Question the lead escalates to the chief of staff"),
});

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
  ack: {
    kind: "read",
    within: durationMs(4 * HOUR_MS),
    onMiss: defaultMissPolicy("chief-of-staff"),
  },
});

export interface BriefReturnedPayload {
  readonly missing: string;
}

export const BriefReturnedPayloadSchema: Schema.Decoder<BriefReturnedPayload> = Schema.Struct({
  missing: engineeringText(
    ENGINEERING_TEXT_MAX,
    "What is missing from the Brief before it can reach the User",
  ),
});

export const BriefReturnedMessageKind: MessageKindDef<BriefReturnedPayload> = defineMessageKind({
  name: "brief-returned",
  payloadSchema: BriefReturnedPayloadSchema,
  template: "{{missing}}",
  ack: {
    kind: "answer",
    shape: "ack",
    within: durationMs(HOUR_MS),
    onMiss: defaultMissPolicy("chief-of-staff"),
  },
});

export type MissedAckAnswer = {
  readonly _tag: "Handled";
  readonly note: string;
};

export const MissedAckAnswerSchema: Schema.Decoder<MissedAckAnswer> = tag("Handled", {
  note: engineeringText(ENGINEERING_TEXT_MAX, "How the missed acknowledgement was handled"),
});
