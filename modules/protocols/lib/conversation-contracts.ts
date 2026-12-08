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
  type CaseRef,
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
      description: "Non-reserved operation delegable when the User is away",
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
    readonly awaits: EngineFieldDef<TypeDef<readonly CaseRef[]>>;
    readonly awaitReason: ManagedOptional<string>;
    readonly orderedProject: ManagedOptional<string>;
  }
> = fields({
  ...sharedConversationFields,
  project: nonEmpty,
  escalationQuestion: engine(t.optional(nonEmpty), { allowFromParentEffect: true }),
  awaits: engine(t.array(caseRef), { default: [] }),
  awaitReason: engine(t.optional(engineeringText()), { allowFromParentEffect: false }),
  orderedProject: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
});

const ask = <C extends AnyContract>(operation: C) => ({ brief: stdBrief, operation });
const decide = <C extends AnyContract>(operation: C) => ({
  operation,
  outcome: decisionOutcome,
  decisions: someDecisions,
});

const orderProject = "Project id that owns this outcome";

export function talkingAnswer(
  [first, ...rest]: readonly string[],
  includeDelegate = false,
  includeAwait = false,
): Contract<
  "talking-answer" | "escalation-talking-answer",
  AnyUnionType,
  unknown,
  TalkingAnswer["_tag"]
> {
  // A contract name is one schema, so the escalation's shape, which adds Await, has its own name.
  return contract(
    includeAwait ? "escalation-talking-answer" : "talking-answer",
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
        // The same limit as note-due's note, so a note the wake cannot carry is refused here.
        understood: engineeringText(
          ENGINEERING_TEXT_MAX,
          "The note to act on once the named cases end",
        ),
        after: t.array(caseRef, {
          nonEmpty: true,
          audience: "agent",
          description:
            "Case ids this note waits for; the chief of staff is woken when all have ended",
        }),
      },
      Reply: {
        summary: agentText("Concise summary of the reply"),
        understood: agentText("What the chief of staff understood and records"),
      },
      Order: {
        project:
          first === undefined
            ? agentText(orderProject, ["demo-app"])
            : t.enum([first, ...rest], { description: orderProject, audience: "agent" }),
        title: agentText("Short outcome title"),
        doneWhen: agentText("Observable condition that closes the outcome"),
        subtraction: engineeringText(
          ENGINEERING_TEXT_MAX,
          "What this outcome removes or simplifies",
        ),
        decisions: decisionsField,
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
      // Only an escalation awaits other cases; a root conversation's one wait is Hold.
      ...(includeAwait
        ? {
            Await: {
              cases: t.array(caseRef, {
                nonEmpty: true,
                audience: "agent",
                description:
                  "Case ids this escalation waits on; it is owed again when every one has ended",
              }),
              reason: engineeringText(2000, "What the answer needs from those cases"),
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
    UserReply: {
      reply: engineeringText(ENGINEERING_TEXT_MAX, "The User's reply to the pending question"),
    },
    ResolveDecision: {
      outcome: decisionOutcome,
      decisions: someDecisions,
    },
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
