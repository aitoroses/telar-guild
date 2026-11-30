import {
  ack,
  contract,
  guide,
  message,
  protocolRef,
  role,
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

export const ConversationAnsweredMessageKind: MessageKind<
  "conversation-answered",
  StructContract<string, { readonly title: TypeDef<string>; readonly said: TypeDef<string> }>
> = message("conversation-answered", {
  payload: contract("conversation-answered-payload", {
    title: engineeringText(200, "Title of the conversation that was answered"),
    said: engineeringText(
      ENGINEERING_TEXT_MAX,
      "What the conversation's answer recorded: a note, an order's title or a close reason",
    ),
  }),
  template: (payload) => guide`${payload.title}: ${payload.said}`,
  ack: ack.read({ within: 4 * HOUR_MS, onMiss: followUp }),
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
