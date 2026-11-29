import type { SendHookInput, SendVerdict } from "../../config/index.ts";
import { AskBriefMessageKind } from "../../messages/index.ts";
import { BRIEF_CLEAR_STEP_NAME, CONVERSATION_PROTOCOL_NAME } from "./conversation.ts";

export const BRIEF_ORIGIN_DENY_REASON = "a Brief to the user must come from its clarity step";

const BRIEF_MESSAGE_KINDS: ReadonlySet<string> = new Set([AskBriefMessageKind.name]);

export function evaluateGuildSendPolicy(input: SendHookInput): SendVerdict {
  if (
    input.subject["_tag"] === "Message" &&
    BRIEF_MESSAGE_KINDS.has(input.subject.messageKind) &&
    (input.toRole === "user" || input.seat.role === "user")
  ) {
    const approved =
      input.case.protocol === CONVERSATION_PROTOCOL_NAME &&
      input.subject.origin !== undefined &&
      input.subject.origin["_tag"] === "Step" &&
      input.subject.origin.step === BRIEF_CLEAR_STEP_NAME;
    if (!approved) {
      return { _tag: "Deny", reason: BRIEF_ORIGIN_DENY_REASON };
    }
  }
  return { _tag: "Allow" };
}
