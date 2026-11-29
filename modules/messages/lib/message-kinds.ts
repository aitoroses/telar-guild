import {
  ack,
  contract,
  guide,
  message,
  role,
  t,
  type MessageKind,
  type StructContract,
  type TypeDef,
} from "telar/spec";
import { defaultMissPolicy, HOUR_MS } from "./ack.ts";
import { BriefContract, type BriefFields, ENGINEERING_TEXT_MAX } from "./brief.ts";

const followUp = defaultMissPolicy(role("chief-of-staff", { view: "all" }));

export const AskBriefMessageKind: MessageKind<
  "ask-brief",
  StructContract<string, { readonly brief: StructContract<"std-brief", BriefFields> }>
> = message("ask-brief", {
  payload: contract("ask-brief-payload", { brief: BriefContract }),
  template: (payload) => guide`${payload.brief}`,
  ack: ack.read({ within: 4 * HOUR_MS, onMiss: followUp }),
});

export const BriefReturnedMessageKind: MessageKind<
  "brief-returned",
  StructContract<string, { readonly missing: TypeDef<string> }>
> = message("brief-returned", {
  payload: contract("brief-returned-payload", {
    missing: t.string({
      nonEmpty: true,
      maxLength: ENGINEERING_TEXT_MAX,
      audience: "agent",
      description: "What is missing from the Brief before it can reach the User",
    }),
  }),
  template: (payload) => guide`${payload.missing}`,
  ack: ack.answer({ shape: "ack", within: HOUR_MS, onMiss: followUp }),
});
