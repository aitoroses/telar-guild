import * as Effect from "effect/Effect";
import type { SendHookInput, SendVerdict } from "../../config/index.ts";
import { askBrief } from "./conversation-contracts.ts";
import {
  BRIEF_CLEAR_STEP_NAME,
  CONVERSATION_PROTOCOL_NAME,
  ESCALATION_PROTOCOL_NAME,
} from "./conversation.ts";

export const BRIEF_ORIGIN_DENY_REASON = "a Brief to the user must come from its clarity step";

export interface ApprovedUserMessageStep {
  readonly protocol: string;
  readonly step: string;
}

export const APPROVED_USER_MESSAGE_STEPS: readonly ApprovedUserMessageStep[] = [
  { protocol: CONVERSATION_PROTOCOL_NAME, step: BRIEF_CLEAR_STEP_NAME },
  { protocol: ESCALATION_PROTOCOL_NAME, step: BRIEF_CLEAR_STEP_NAME },
];

export function evaluateGuildSendPolicy(input: SendHookInput): SendVerdict {
  const { subject } = input;
  if (subject["_tag"] === "Message") {
    // Telar tries another recipient on denial. Investigators cannot read a
    // stalled seat's inbox or act on a case outside their investigation.
    if (
      subject.messageKind === "stuck-notice" &&
      [input.toRole, input.seat.role].some((role) => role === "gardener" || role === "retro")
    )
      return { _tag: "Deny", reason: "Investigators cannot handle stalled seats" };
    const notice = subject.messageKind === "investigation-due";
    if (
      subject.messageKind === "investigation-report" &&
      !(
        subject.origin?.["_tag"] === "Step" &&
        subject.origin.step === "report-clean" &&
        (input.case.protocol === "retro" || input.case.protocol === "garden") &&
        input.toRole === "chief-of-staff" &&
        input.seat.role === "chief-of-staff"
      )
    )
      return {
        _tag: "Deny",
        reason: "Only a directed investigation can return its report to the chief",
      };
    const notifier =
      subject.origin?.["_tag"] === "Seat" && subject.origin.role === "investigation-notifier";
    if (
      (notice || notifier) &&
      !(
        notice &&
        notifier &&
        input.case.protocol === "area" &&
        input.toRole === "chief-of-staff" &&
        input.seat.role === "chief-of-staff"
      )
    )
      return {
        _tag: "Deny",
        reason: "Investigation notices go only from the installation to the chief on an area",
      };
  }
  const isUserRecipient = input.toRole === "user" || input.seat.role === "user";
  const isChiefAskBrief =
    input.subject["_tag"] === "Message" &&
    input.subject.messageKind === askBrief.name &&
    (input.toRole === "chief-of-staff" || input.seat.role === "chief-of-staff");
  if (input.subject["_tag"] === "Message" && (isUserRecipient || isChiefAskBrief)) {
    const origin = input.subject.origin;
    const approved =
      origin !== undefined &&
      origin["_tag"] === "Step" &&
      APPROVED_USER_MESSAGE_STEPS.some(
        (entry) => entry.protocol === input.case.protocol && entry.step === origin.step,
      );
    if (!approved) {
      return { _tag: "Deny", reason: BRIEF_ORIGIN_DENY_REASON };
    }
  }
  return { _tag: "Allow" };
}

export function composeGuildSendPolicy<E = never, R = never>(
  input: SendHookInput,
  teamHook?: (input: SendHookInput) => Effect.Effect<SendVerdict, E, R>,
): Effect.Effect<SendVerdict, E, R> {
  const builtIn = evaluateGuildSendPolicy(input);
  if (builtIn["_tag"] === "Deny") {
    return Effect.succeed(builtIn);
  }
  if (teamHook === undefined) {
    return Effect.succeed({ _tag: "Allow" });
  }
  return teamHook(input);
}
