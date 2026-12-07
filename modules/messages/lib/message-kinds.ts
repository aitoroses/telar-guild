import {
  ack,
  caseRef,
  contract,
  guide,
  message,
  protocolRef,
  role,
  t,
  type CaseRef,
  type MessageKind,
  type ProtocolRef,
  type StructContract,
  type TypeDef,
} from "telar/spec";
import {
  ENGINEERING_TEXT_MAX,
  HOUR_MS,
  defaultMissPolicy,
  engineeringText,
  stdBrief,
} from "telar/std";

const agentString = (description: string): TypeDef<string> =>
  t.string({ nonEmpty: true, audience: "agent", description });

export const MISSED_ACK: ProtocolRef<"missed-ack"> = protocolRef("missed-ack");

const followUp = defaultMissPolicy(MISSED_ACK, role("chief-of-staff", { view: "all" }));

export const AskBriefMessageKind: MessageKind<
  "ask-brief",
  StructContract<string, { readonly brief: typeof stdBrief }>
> = message("ask-brief", {
  payload: contract("ask-brief-payload", { brief: stdBrief }),
  template: (payload) => guide`${payload.brief}`,
  ack: ack.read({ within: 4 * HOUR_MS, onMiss: followUp }),
});

export const WordMessageKind: MessageKind<
  "word",
  StructContract<string, { readonly brief: typeof stdBrief }>
> = message("word", {
  payload: contract("word-payload", { brief: stdBrief }),
  template: (payload) => guide`${payload.brief}`,
  ack: ack.none(),
});

export const ConversationAnsweredMessageKind: MessageKind<
  "conversation-answered",
  StructContract<string, { readonly title: TypeDef<string>; readonly said: TypeDef<string> }>
> = message("conversation-answered", {
  payload: contract("conversation-answered-payload", {
    title: agentString("Title of the conversation that was answered"),
    said: engineeringText(
      ENGINEERING_TEXT_MAX,
      "What the conversation's answer recorded: a note, an order's title, a close reason or the User's reply",
    ),
  }),
  template: (payload) => guide`${payload.title}: ${payload.said}`,
  ack: ack.none(),
});

type NoteDuePayload = {
  readonly title: TypeDef<string>;
  readonly note: TypeDef<string>;
  readonly after: TypeDef<readonly CaseRef[]>;
};

export const NoteDueMessageKind: MessageKind<
  "note-due",
  StructContract<string, NoteDuePayload>
> = message("note-due", {
  payload: contract("note-due-payload", {
    title: agentString("Title of the conversation that holds the note"),
    note: engineeringText(ENGINEERING_TEXT_MAX, "The held note to act on now"),
    after: t.array(caseRef, {
      audience: "agent",
      description: "Cases the note waited for, all of them now ended",
    }),
  }),
  template: (payload) =>
    guide`${payload.title}: the cases this note waited for have ended. ${payload.note}`,
  ack: ack.none(),
});

export const AreaOpenedMessageKind: MessageKind<
  "area-opened",
  StructContract<string, { readonly area: TypeDef<string> }>
> = message("area-opened", {
  payload: contract("area-opened-payload", {
    area: agentString("Id of the area that opened"),
  }),
  template: (payload) =>
    guide`Area ${payload.area} is open. The User talks to you here: answer OpenTopic on this case to open a topic.`,
  ack: ack.none(),
});

export const BriefReturnedMessageKind: MessageKind<
  "brief-returned",
  StructContract<string, { readonly missing: TypeDef<string> }>
> = message("brief-returned", {
  payload: contract("brief-returned-payload", {
    missing: engineeringText(
      ENGINEERING_TEXT_MAX,
      "What is missing from the Brief before it can reach the User",
    ),
  }),
  template: (payload) => guide`${payload.missing}`,
  ack: ack.answer({ shape: "ack", within: HOUR_MS, onMiss: followUp }),
});

type DelegationTargetPayload = {
  readonly targetInstance: TypeDef<string>;
  readonly targetCase: TypeDef<string>;
  readonly title: TypeDef<string>;
};

export const DelegationCompletedMessageKind: MessageKind<
  "delegation-completed",
  StructContract<string, DelegationTargetPayload & { readonly summary: TypeDef<string> }>
> = message("delegation-completed", {
  payload: contract("delegation-completed-payload", {
    targetInstance: agentString("Target registered telar instance name"),
    targetCase: agentString("Target case id in the remote instance"),
    title: agentString("Short title of the completed delegation"),
    summary: agentString("What was delegated and what follow-up happens on completion"),
  }),
  template: (p) =>
    guide`Delegation "${p.title}" (${p.targetInstance}/${p.targetCase}) completed: ${p.summary}`,
  ack: ack.none(),
});

export const DelegationRejectedMessageKind: MessageKind<
  "delegation-rejected",
  StructContract<string, DelegationTargetPayload>
> = message("delegation-rejected", {
  payload: contract("delegation-rejected-payload", {
    targetInstance: agentString("Rejected target instance value"),
    targetCase: agentString("Rejected target case value"),
    title: agentString("Title of the rejected delegation"),
  }),
  template: (p) =>
    guide`Delegation "${p.title}" was not opened: invalid target ${p.targetInstance}/${p.targetCase} (targetInstance must match ^[a-z][a-z0-9-]*$ and targetCase must match ^c-[0-9]+$)`,
  ack: ack.none(),
});
