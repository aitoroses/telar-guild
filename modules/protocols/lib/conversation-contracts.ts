import {
  ack,
  contract,
  defineClass,
  engine,
  fields,
  guide,
  message,
  msg,
  openOnMiss,
  protocolRef,
  redeliver,
  role,
  t,
  type AnyRole,
  type AnyTaggedStruct,
  type AnyUnionType,
  type AuthClass,
  type Contract,
  type EngineFieldDef,
  type FieldTable,
  type MessageKind,
  type OptionalType,
  type Role,
  type StructContract,
  type TypeDef,
} from "telar/spec";
import {
  ENGINEERING_TEXT_MAX,
  HOUR_MS,
  type ApproveSpendOp,
  type DecisionClass,
  type GrantCredentialOp,
  type NonReservedOperation,
  type OperationClassOf,
  type PendingOperation,
  type RecordedDecision,
  type RemoveContractOp,
  type ReopenRequest,
  type SendExternalMessageOp,
  type StdBrief,
  type TalkingAnswer,
  type WaitingOnYouAnswer,
} from "../../messages/index.ts";
import { GUILD_ROLES } from "./roles.ts";

export const user: Role<"user"> = role("user", GUILD_ROLES.user);
export const chiefOfStaff: Role<"chief-of-staff"> = role(
  "chief-of-staff",
  GUILD_ROLES["chief-of-staff"],
);
export const lead: Role<"lead"> = role("lead", GUILD_ROLES.lead);
export const reviewer: Role<"reviewer"> = role("reviewer", GUILD_ROLES.reviewer);
export const conversationRoles: readonly AnyRole[] = [user, chiefOfStaff, lead, reviewer];

export const decideAsUser: AuthClass<"decide-as-user"> = defineClass("decide-as-user", {
  authorized: [user],
  delegatedWhenAway: [{ role: chiefOfStaff, for: user }],
});
const money = defineClass("money", { authorized: [user] });
const credentials = defineClass("credentials", { authorized: [user] });
const people = defineClass("people", { authorized: [user] });
const irreversible = defineClass("irreversible", { authorized: [user] });
export const decisionClasses: readonly [
  AuthClass<"decide-as-user">,
  ...AuthClass<DecisionClass>[],
] = [decideAsUser, money, credentials, people, irreversible];

const nonEmpty: TypeDef<string> = t.string({ nonEmpty: true });
const stdBrief: TypeDef<StdBrief> = t.ref("std-brief");

type Optional<T> = OptionalType<TypeDef<T>>;
type ManagedOptional<T> = EngineFieldDef<Optional<T>>;

export const conversationData: FieldTable<{
  readonly kind: TypeDef<"subject" | "person" | "ritual">;
  readonly title: TypeDef<string>;
  readonly doneWhen: TypeDef<string>;
  readonly area: TypeDef<string>;
  readonly escalationQuestion: ManagedOptional<string>;
  readonly notes: TypeDef<readonly string[]>;
  readonly decisions: EngineFieldDef<TypeDef<readonly Readonly<RecordedDecision>[]>>;
  readonly pendingOperation: ManagedOptional<PendingOperation>;
  readonly pendingDecisionClass: ManagedOptional<DecisionClass>;
  readonly pendingBrief: ManagedOptional<StdBrief>;
  readonly pendingAsk: ManagedOptional<string>;
  readonly previousCase: Optional<string>;
}> = fields({
  kind: t.enum(["subject", "person", "ritual"]),
  title: nonEmpty,
  doneWhen: nonEmpty,
  area: nonEmpty,
  escalationQuestion: engine(t.optional(nonEmpty), { allowFromParentEffect: true }),
  notes: t.array(nonEmpty),
  decisions: engine(t.array(t.ref<Readonly<RecordedDecision>>("recorded-decision")), {
    default: [],
    allowFromParentEffect: false,
  }),
  pendingOperation: engine(t.optional(t.ref<PendingOperation>("pending-op")), {
    allowFromParentEffect: false,
  }),
  pendingDecisionClass: engine(t.optional(t.ref<DecisionClass>("decision-class")), {
    allowFromParentEffect: false,
  }),
  pendingBrief: engine(t.optional(stdBrief), { allowFromParentEffect: false }),
  pendingAsk: engine(t.optional(nonEmpty), { allowFromParentEffect: false }),
  previousCase: t.optional(nonEmpty),
});

const agentText = (description: string, examples?: readonly string[]) =>
  t.string({
    nonEmpty: true,
    audience: "agent",
    description,
    ...(examples !== undefined ? { examples } : {}),
  });

const nonReservedOp = t.ref<NonReservedOperation>("non-reserved-op");
const approveSpendOp = t.ref<ApproveSpendOp>("approve-spend-op");
const grantCredentialOp = t.ref<GrantCredentialOp>("grant-credential-op");
const sendExternalMessageOp = t.ref<SendExternalMessageOp>("send-external-message-op");
const removeContractOp = t.ref<RemoveContractOp>("remove-contract-op");

const decisionOutcome = t.enum(["approve", "reject"], {
  description: "Whether the pending operation is approved or rejected",
  audience: "agent",
});

const ask = <Op>(operation: TypeDef<Op>) => ({ brief: stdBrief, operation });
const decide = <Op>(operation: TypeDef<Op>, rationale: string) => ({
  operation,
  outcome: decisionOutcome,
  rationale: agentText(rationale),
});

const orderProject = "Project id that owns this outcome";

export function talkingAnswer([first, ...rest]: readonly string[]): Contract<
  "talking-answer",
  AnyUnionType,
  TalkingAnswer,
  TalkingAnswer["_tag"]
> {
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
        subtraction: t.string({
          nonEmpty: true,
          maxLength: ENGINEERING_TEXT_MAX,
          audience: "agent",
          description: "What this outcome removes or simplifies",
        }),
      },
      AskNonReserved: ask(nonReservedOp),
      AskSpend: ask(approveSpendOp),
      AskCredential: ask(grantCredentialOp),
      AskExternalMessage: ask(sendExternalMessageOp),
      AskIrreversible: ask(removeContractOp),
      DecideNonReserved: decide(
        nonReservedOp,
        "Why this non-reserved operation is approved or rejected",
      ),
      DecideSpend: decide(approveSpendOp, "Why this spend is approved or rejected"),
      DecideCredential: decide(
        grantCredentialOp,
        "Why this credential grant is approved or rejected",
      ),
      DecideExternalMessage: decide(
        sendExternalMessageOp,
        "Why this external message is approved or rejected",
      ),
      DecideIrreversible: decide(
        removeContractOp,
        "Why this irreversible action is approved or rejected",
      ),
      CloseRequest: { reason: agentText("Why the conversation is ready to close") },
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
    UserReply: { reply: agentText("The User's reply to the pending question") },
    ResolveDecision: {
      outcome: decisionOutcome,
      rationale: agentText("Reason for approving or rejecting the pending operation"),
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

const askBriefPayload = contract("ask-brief-payload", { brief: stdBrief });

export const askBrief: MessageKind<
  "ask-brief",
  StructContract<
    string,
    {
      readonly brief: TypeDef<StdBrief>;
    }
  >
> = message("ask-brief", {
  payload: askBriefPayload,
  template: (p) => guide`${p.brief}`,
  ack: ack.read({
    within: 4 * HOUR_MS,
    onMiss: [
      redeliver(),
      openOnMiss(protocolRef("missed-ack"), {
        for: chiefOfStaff,
        data: { message: msg.id, messageKind: msg.kind, toRole: msg.toRole },
      }),
    ],
  }),
});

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
