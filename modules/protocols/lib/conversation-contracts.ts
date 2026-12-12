import {
  caseRef,
  contract,
  engine,
  fields,
  t,
  type AnyContract,
  type AnyTaggedStruct,
  type AnyTypeDef,
  type AnyUnionType,
  type AuthClass,
  type Contract,
  type EngineFieldDef,
  type FieldTable,
  type OptionalType,
  type TypeDef,
} from "telar/spec";
import { ENGINEERING_TEXT_MAX, engineeringText, stdBrief, type StdBrief } from "telar/std";
import type {
  DecisionClass,
  OperationClassOf,
  DecisionRecord,
  PendingOperation,
  ReopenRequest,
  TalkingAnswer,
  WaitingOnYouAnswer,
} from "../../messages/index.ts";
import { decisionOutcome, decisionRecord, decisionsField, someDecisions } from "./decisions.ts";
import { credentials, decideAsUser, irreversible, money, people } from "./roles.ts";

const nonEmpty: TypeDef<string> = t.string({ nonEmpty: true });
const agentText = (description: string, examples?: readonly string[]) =>
  t.string({
    nonEmpty: true,
    audience: "agent",
    description,
    ...(examples !== undefined ? { examples } : {}),
  });

const workTarget = (description: string) =>
  t.string({
    nonEmpty: true,
    audience: "agent",
    description,
    validator: "telar.std/work-target/1",
  });

const decisionClassContract: Contract<"decision-class", AnyTypeDef, DecisionClass> = contract(
  "decision-class",
  t.enum(["decide-as-user", "money", "credentials", "people", "irreversible"], {
    description: "Authorization class governing this decision",
    audience: "agent",
  }),
);
const nonReservedOp = contract(
  "non-reserved-op",
  t.union(
    {
      SetPriority: {
        project: agentText("Target project id", ["beta"]),
        level: t.enum(["low", "normal", "high"], {
          description: "New priority level",
          audience: "agent",
        }),
      },
      ScheduleWindow: {
        project: agentText("Target project id", ["beta"]),
        window: t.enum(["now", "next", "later"], {
          description: "Scheduling window",
          audience: "agent",
        }),
      },
      AcceptScope: {
        project: agentText("Target project id", ["beta"]),
        scopeId: agentText("Scope identifier to accept", ["v2"]),
      },
    },
    {
      description: "Non-reserved operation decided directly by the chief of staff",
      audience: "agent",
    },
  ),
);
const approveSpendOp = contract(
  "approve-spend-op",
  t.tagged(
    "ApproveSpend",
    {
      budgetRef: agentText("Budget reference to charge", ["infra-q4"]),
      maxUsd: t.number({
        exclusiveMin: 0,
        description: "Maximum spend authorized in USD",
        audience: "agent",
        examples: [500],
      }),
    },
    { description: "Reserved money spend authorization", audience: "agent" },
  ),
);
const grantCredentialOp = contract(
  "grant-credential-op",
  t.tagged(
    "GrantCredential",
    {
      secretRef: agentText("Secret reference to grant", ["env:PROD_KEY"]),
      target: agentText("Target system receiving the credential", ["ci"]),
    },
    { description: "Reserved credential grant", audience: "agent" },
  ),
);
const sendExternalMessageOp = contract(
  "send-external-message-op",
  t.tagged(
    "SendExternalMessage",
    {
      recipientRef: agentText("External recipient reference", ["ext:partner"]),
      channel: agentText("Delivery channel for the external message", ["email"]),
    },
    { description: "Reserved external message to people", audience: "agent" },
  ),
);
const removeContractOp = contract(
  "remove-contract-op",
  t.tagged(
    "RemoveContract",
    { contractRef: agentText("Irreversible contract or resource reference", ["ctr-9"]) },
    { description: "Reserved irreversible removal", audience: "agent" },
  ),
);
const pendingOp: Contract<"pending-op", AnyTypeDef, PendingOperation, PendingOperation["_tag"]> =
  contract(
    "pending-op",
    t.unionOf([
      nonReservedOp,
      approveSpendOp,
      grantCredentialOp,
      sendExternalMessageOp,
      removeContractOp,
    ]),
  );
type Optional<T> = OptionalType<TypeDef<T>>;
type ManagedOptional<T> = EngineFieldDef<Optional<T>>;

type SharedConversationFields = {
  readonly kind: TypeDef<"subject" | "person" | "ritual">;
  readonly title: TypeDef<string>;
  readonly doneWhen: TypeDef<string>;
  readonly first: Optional<string>;
  readonly area: TypeDef<string>;
  readonly notes: TypeDef<readonly string[]>;
  readonly decisions: EngineFieldDef<TypeDef<readonly DecisionRecord[]>>;
  readonly pendingOperation: EngineFieldDef<OptionalType<typeof pendingOp>>;
  readonly pendingDecisionClass: EngineFieldDef<OptionalType<typeof decisionClassContract>>;
  readonly pendingBrief: EngineFieldDef<OptionalType<typeof stdBrief>>;
  readonly pendingAsk: ManagedOptional<string>;
  readonly improvementRun: Optional<string>;
  readonly previousCase: Optional<string>;
};

const sharedConversationFields: SharedConversationFields = {
  kind: t.enum(["subject", "person", "ritual"]),
  title: nonEmpty,
  doneWhen: nonEmpty,
  first: t.optional(nonEmpty),
  area: nonEmpty,
  notes: t.array(nonEmpty),
  decisions: engine(t.array(decisionRecord), {
    default: [],
    allowFromParentEffect: false,
  }),
  pendingOperation: engine(t.optional(pendingOp), { allowFromParentEffect: false }),
  pendingDecisionClass: engine(t.optional(decisionClassContract), {
    allowFromParentEffect: false,
  }),
  pendingBrief: engine(t.optional(stdBrief), { allowFromParentEffect: false }),
  pendingAsk: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
  improvementRun: t.optional(nonEmpty),
  previousCase: t.optional(nonEmpty),
};

export const conversationData: FieldTable<SharedConversationFields> =
  fields(sharedConversationFields);

export const federatedConversationData: FieldTable<
  SharedConversationFields & {
    readonly pendingTargetInstance: ManagedOptional<string>;
    readonly pendingTargetCase: ManagedOptional<string>;
    readonly pendingDelegationTitle: ManagedOptional<string>;
    readonly pendingDelegationSummary: ManagedOptional<string>;
  }
> = fields({
  ...sharedConversationFields,
  pendingTargetInstance: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
  pendingTargetCase: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
  pendingDelegationTitle: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
  pendingDelegationSummary: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
});

export const escalationData: FieldTable<
  SharedConversationFields & {
    readonly project: TypeDef<string>;
    readonly escalationQuestion: ManagedOptional<string>;
  }
> = fields({
  ...sharedConversationFields,
  project: nonEmpty,
  escalationQuestion: engine(t.optional(nonEmpty), { allowFromParentEffect: true }),
});

const ask = <C extends AnyContract>(operation: C) => ({ brief: stdBrief, operation });
const decide = <C extends AnyContract>(operation: C) => ({
  operation,
  outcome: decisionOutcome,
  decisions: someDecisions,
});

const promotionProject = "Project id whose architect evaluates the gate promotion";

const projectField = ([first, ...rest]: readonly string[], description: string) =>
  first === undefined
    ? agentText(description, ["demo-app"])
    : t.enum([first, ...rest], { description, audience: "agent" });

/** What an Order opens: the outcome's project, title, doneWhen and subtraction. */
const orderFields = (projectIds: readonly string[]) => ({
  project: projectField(projectIds, "Project id that owns this outcome"),
  title: agentText("Short outcome title"),
  doneWhen: agentText("Observable condition that closes the outcome"),
  subtraction: engineeringText(ENGINEERING_TEXT_MAX, "What this outcome removes or simplifies"),
});

/** An OrderPart is an Order that also names the spec issue it is part of (ADR 0118). */
const specRef = t.string({
  nonEmpty: true,
  audience: "agent",
  description: "Repository-qualified spec issue",
  examples: ["example/project#1"],
  validator: "telar.std/issue-ref/1",
});

const after = t.array(caseRef, {
  nonEmpty: true,
  audience: "agent",
  description: "Case ids this note waits for; the chief of staff owes the hold when all have ended",
});

/**
 * What the chief of staff answers on a due hold: Order or OrderPart opens the work under the root
 * conversation, Hold waits again on new cases, and Drop ends it. Decisions stay on the conversation.
 */
export function holdAnswer(
  projectIds: readonly string[],
): Contract<"hold-answer", AnyUnionType, unknown, "Order" | "OrderPart" | "Hold" | "Drop"> {
  const order = orderFields(projectIds);
  return contract(
    "hold-answer",
    t.union({
      Order: order,
      OrderPart: { ...order, specRef },
      Hold: { after },
      Drop: {
        reason: agentText("Why the held note is dropped instead of acted on"),
      },
    }),
  );
}

export function talkingAnswer(
  projectIds: readonly string[],
  includeDelegate = false,
): Contract<"talking-answer", AnyUnionType, unknown, TalkingAnswer["_tag"]> {
  const order = { ...orderFields(projectIds), decisions: decisionsField };
  return contract(
    "talking-answer",
    t.union({
      Note: {
        understood: agentText("What the chief of staff understood from the conversation"),
        openQuestions: t.optional(
          t.array(agentText("An open question still unresolved"), {
            description: "Remaining open questions",
            audience: "agent",
          }),
        ),
      },
      Hold: {
        // Bounded, because the hold this opens shows the note on the chief of staff's debt.
        understood: engineeringText(
          ENGINEERING_TEXT_MAX,
          "The note to act on once the named cases end",
        ),
        after,
      },
      Reply: {
        summary: agentText("Concise summary of the reply"),
        understood: agentText("What the chief of staff understood and records"),
      },
      Order: order,
      OrderPart: { ...order, specRef },
      Prioritize: {
        target: workTarget(
          "Use group:owner/repository#number for a spec or case:id for one outcome",
        ),
        position: t.enum(["first", "before", "clear"], {
          description: "Move first, move before another ranked target, or clear the position",
          audience: "agent",
        }),
        before: t.optional(workTarget("Ranked target to precede when position is before")),
        expiresAtMs: t.optional(
          t.int({
            min: 1,
            description: "UTC millisecond deadline for a temporary order. Omit for clear.",
            audience: "agent",
          }),
        ),
        reason: agentText("Why the order is changing"),
      },
      ProposeGatePromotion: {
        project: projectField(projectIds, promotionProject),
        check: agentText("Advisory check id proposed for promotion to gating", [
          "guild.example-gate",
        ]),
        title: agentText("Short title for the gate promotion review"),
        rationale: engineeringText(
          ENGINEERING_TEXT_MAX,
          "Why this advisory check is ready to be evaluated for promotion",
        ),
      },
      ...(includeDelegate
        ? {
            Delegate: {
              targetInstance: agentText(
                "Target registered telar instance name matching ^[a-z][a-z0-9-]*$",
                ["telar"],
              ),
              targetCase: agentText("Target canonical telar case id matching ^c-[0-9]+$", [
                "c-000012",
              ]),
              title: agentText("Short title for the delegated work"),
              summary: agentText("What was delegated and what follow-up happens on completion"),
            },
          }
        : {}),
      AskNonReserved: ask(nonReservedOp),
      AskSpend: ask(approveSpendOp),
      AskCredential: ask(grantCredentialOp),
      AskExternalMessage: ask(sendExternalMessageOp),
      AskIrreversible: ask(removeContractOp),
      DecideNonReserved: decide(nonReservedOp),
      DecideSpend: decide(approveSpendOp),
      DecideCredential: decide(grantCredentialOp),
      DecideExternalMessage: decide(sendExternalMessageOp),
      DecideIrreversible: decide(removeContractOp),
      CloseRequest: {
        reason: agentText(
          "Final answer or rationale closing this conversation (on an escalation, delivered to the lead as the answer)",
        ),
      },
    }),
  );
}

export const waitingAnswer: Contract<
  "waiting-on-you-answer",
  AnyUnionType,
  WaitingOnYouAnswer,
  WaitingOnYouAnswer["_tag"]
> = contract(
  "waiting-on-you-answer",
  t.union({
    UserReply: t.struct(
      {
        reply: engineeringText(
          ENGINEERING_TEXT_MAX,
          "The User's reply to the pending question, recorded by the chief of staff",
        ),
      },
      {
        description: "Record the User's reply to the pending question",
        audience: "agent",
      },
    ),
    ResolveDecision: t.struct(
      {
        outcome: decisionOutcome,
        decisions: someDecisions,
      },
      {
        description:
          "Record the decision resolving the pending ask; reserved classes (money, credentials, people, irreversible) require a user-message typed ref in decisions/*/evidence",
        audience: "agent",
      },
    ),
  }),
);

export const reopenRequest: Contract<"reopen-request", AnyTaggedStruct, ReopenRequest, "Reopen"> =
  contract(
    "reopen-request",
    t.tagged("Reopen", {
      reason: agentText("Why the closing conversation is reopened"),
    }),
  );

export {
  AskBriefMessageKind as askBrief,
  BriefReturnedMessageKind as briefReturned,
  ConversationAnsweredMessageKind as conversationAnswered,
  DelegationRejectedMessageKind as delegationRejected,
} from "../../messages/index.ts";

type Decisions = Extract<TalkingAnswer, { readonly _tag: `Decide${string}` }>;
type Asking = Extract<TalkingAnswer, { readonly _tag: `Ask${string}` }>;

export type DecisionRoutes = {
  readonly [D in Decisions as D["_tag"]]: {
    readonly decide: D["_tag"];
    readonly ask: D["_tag"] extends `Decide${infer Operation}`
      ? Extract<Asking["_tag"], `Ask${Operation}`>
      : never;
    readonly suffix: string;
    readonly cls: AuthClass<OperationClassOf<D["operation"]>>;
  };
};

export const decisionRoutes: readonly DecisionRoutes[keyof DecisionRoutes][] = [
  { decide: "DecideNonReserved", ask: "AskNonReserved", suffix: "non-reserved", cls: decideAsUser },
  { decide: "DecideSpend", ask: "AskSpend", suffix: "money", cls: money },
  { decide: "DecideCredential", ask: "AskCredential", suffix: "credentials", cls: credentials },
  { decide: "DecideExternalMessage", ask: "AskExternalMessage", suffix: "people", cls: people },
  {
    decide: "DecideIrreversible",
    ask: "AskIrreversible",
    suffix: "irreversible",
    cls: irreversible,
  },
];

export type { StdBrief };
