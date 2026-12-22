import {
  ack,
  contract,
  guide,
  message,
  protocolRef,
  role,
  t,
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

export const InvestigationDueMessageKind: MessageKind<
  "investigation-due",
  StructContract<
    string,
    {
      readonly project: TypeDef<string>;
      readonly mode: TypeDef<"retro" | "garden">;
      readonly repo: TypeDef<string>;
    }
  >
> = message("investigation-due", {
  payload: contract("investigation-due-payload", {
    project: agentString("Project from improvements-due"),
    mode: t.enum(["retro", "garden"]),
    repo: t.string(),
  }),
  template: (p) =>
    guide`Scheduled review for ${p.project} (${p.mode}, repo ${p.repo}). Recheck improvements-due after delivery duties. Open the matching due investigation only if its seat is automated and no run is active. Review the report against later evidence. This message grants no approval.`,
  ack: ack.none(),
});

export const InvestigationReportMessageKind: MessageKind<
  "investigation-report",
  StructContract<string, { readonly run: TypeDef<string> }>
> = message("investigation-report", {
  payload: contract("investigation-report-payload", {
    run: agentString("Closed investigation with a requested report"),
  }),
  template: (p) =>
    guide`Read telar case ${p.run} --data --json and telar query investigation-cost ${p.run}. Report the answer, limits and cost to the requester. Distinguish missing evidence from a finding that nothing needs changing. This report grants no approval or retry.`,
  ack: ack.none(),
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

export const AttemptStoppedMessageKind: MessageKind<
  "attempt-stopped",
  StructContract<string, { readonly title: TypeDef<string> }>
> = message("attempt-stopped", {
  payload: contract("attempt-stopped-payload", {
    title: agentString("Title of the attempt that ended without delivery"),
  }),
  template: (payload) =>
    guide`Attempt stopped. Check telar query objectives for ${payload.title}. Inspect the parent, replacements and prior decisions before acting. Record the remaining owner, an explicit stop or a hold with a review condition. An ended attempt grants no new allowance.`,
  ack: ack.none(),
});
