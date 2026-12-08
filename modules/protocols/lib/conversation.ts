import {
  answer,
  append,
  authorize,
  bound,
  casesEnded,
  cause,
  checkFailed,
  childrenEnded,
  childrenEndedIn,
  emit,
  fromAnswer,
  guide,
  literal,
  openChild,
  protocol,
  protocolRef,
  roleView,
  set,
  step,
  type AnyProtocol,
  type UpcasterId,
} from "telar/spec";
import { CLARITY_QUESTION_ID, CLARITY_QUESTION_VERSION, clarityJudgment } from "./clarity.ts";
import { recordDecisions } from "./decisions.ts";
import { DELEGATION_PROTOCOL_NAME, delegationTargetValid } from "./delegation.ts";
import { HOLD_PROTOCOL_NAME } from "./hold.ts";
import {
  askBrief,
  conversationAnswered,
  conversationData,
  decisionRoutes,
  delegationRejected,
  escalationData,
  federatedConversationData,
  reopenRequest,
  talkingAnswer,
  waitingAnswer,
} from "./conversation-contracts.ts";
import { chiefOfStaff, decisionClasses, lead, reviewer, topic, user } from "./roles.ts";
import type { Turn } from "./turns.ts";
import { conversationUpcaster, escalationUpcaster } from "./upcasters.ts";

export const CONVERSATION_PROTOCOL_NAME = "conversation";
export const ESCALATION_PROTOCOL_NAME = "escalation";
export const BRIEF_CLEAR_STEP_NAME = "brief-clear";

const outcomeRef = protocolRef("outcome");
const delegationRef = protocolRef(DELEGATION_PROTOCOL_NAME);
const holdRef = protocolRef(HOLD_PROTOCOL_NAME);

export interface ConversationProtocolOptions {
  readonly defaultMaxExchanges: number;
  readonly areaMaxExchanges: Readonly<Record<string, number>>;
  readonly projectIds: readonly string[];
  readonly federation?: boolean;
}

function buildDialogProtocol(
  name: typeof CONVERSATION_PROTOCOL_NAME | typeof ESCALATION_PROTOCOL_NAME,
  data: typeof conversationData | typeof federatedConversationData | typeof escalationData,
  opts: ConversationProtocolOptions & { readonly notifyLead: boolean },
  upcaster?: UpcasterId,
): AnyProtocol {
  const allowDelegation = !opts.notifyLead && opts.federation === true;
  const talking = talkingAnswer(opts.projectIds, opts.federation === true, opts.notifyLead);
  const exchanges = bound("exchanges", {
    max: opts.defaultMaxExchanges,
    ...(Object.keys(opts.areaMaxExchanges).length > 0
      ? { byField: { field: data.area, values: opts.areaMaxExchanges } }
      : {}),
    onLimit: chiefOfStaff,
  });
  // A root conversation's talking steps owe nothing: a message wakes the chief of staff instead.
  // An escalation's stay owed, because the lead waits on them.
  const standing = opts.notifyLead ? {} : { optional: true as const };
  const answered = (said: string) =>
    opts.notifyLead
      ? [
          emit(conversationAnswered, {
            to: lead,
            payload: { title: data.title, said: fromAnswer(said) },
          }),
        ]
      : [];

  const fed = federatedConversationData;
  const targetValid = delegationTargetValid({
    targetInstance: fed.pendingTargetInstance,
    targetCase: fed.pendingTargetCase,
  });
  const delegationSteps = allowDelegation
    ? [
        step("delegate", {
          from: "talking",
          to: "checking-delegation",
          ...standing,
          needs: [answer([user, chiefOfStaff], talking, ["Delegate"])],
          then: [
            set(fed.pendingTargetInstance, fromAnswer("targetInstance")),
            set(fed.pendingTargetCase, fromAnswer("targetCase")),
            set(fed.pendingDelegationTitle, fromAnswer("title")),
            set(fed.pendingDelegationSummary, fromAnswer("summary")),
          ],
          bound: exchanges,
        }),
        step("delegation-valid", {
          from: "checking-delegation",
          to: "talking",
          needs: [targetValid],
          then: [
            openChild(delegationRef, {
              for: chiefOfStaff,
              data: {
                targetInstance: fed.pendingTargetInstance,
                targetCase: fed.pendingTargetCase,
                title: fed.pendingDelegationTitle,
                summary: fed.pendingDelegationSummary,
              },
            }),
          ],
        }),
        step("delegation-invalid", {
          from: "checking-delegation",
          to: "talking",
          needs: [checkFailed(targetValid)],
          then: [
            emit(delegationRejected, {
              to: chiefOfStaff,
              payload: {
                targetInstance: fed.pendingTargetInstance,
                targetCase: fed.pendingTargetCase,
                title: fed.pendingDelegationTitle,
              },
            }),
          ],
        }),
      ]
    : [];
  // Only a root conversation queues work behind other cases: a held note opens a hold child that
  // wakes the chief of staff when every case it names has ended.
  const holdSteps = opts.notifyLead
    ? []
    : [
        step("hold-note", {
          from: "talking",
          to: "talking",
          ...standing,
          needs: [answer(chiefOfStaff, talking, ["Hold"])],
          then: [
            append(data.notes, fromAnswer("understood")),
            openChild(holdRef, {
              for: chiefOfStaff,
              data: {
                title: data.title,
                note: fromAnswer("understood"),
                after: fromAnswer("after"),
              },
            }),
          ],
          bound: exchanges,
        }),
      ];

  // Only an escalation awaits other cases (ADR 0105): while awaiting the chief of staff owes
  // nothing, and the end of every awaited case returns it to talking.
  const esc = escalationData;
  const awaitSteps = opts.notifyLead
    ? [
        step("await", {
          from: "talking",
          to: "awaiting",
          needs: [answer(chiefOfStaff, talking, ["Await"])],
          then: [
            set(esc.awaits, fromAnswer("cases")),
            set(esc.awaitReason, fromAnswer("reason")),
            append(data.notes, fromAnswer("reason")),
            ...answered("reason"),
          ],
          bound: exchanges,
          guide: guide`When the escalation can only be answered after another open case ends, answer Await with its case ids and the reason, and end the turn; the escalation is owed to you again once every awaited case has ended. Never await this escalation or an ancestor.`,
        }),
        step("awaited", {
          from: "awaiting",
          to: "talking",
          needs: [casesEnded({ field: esc.awaits })],
          then: [set(esc.awaits, literal([]))],
        }),
        // Optional and unbounded, so awaiting stays owed by no one and a wait that can never end
        // always has a way out, whatever is left of the exchange budget.
        step("close-awaiting", {
          from: "awaiting",
          to: "closing",
          optional: true,
          needs: [answer([user, chiefOfStaff], talking, ["CloseRequest"])],
          then: [set(esc.awaits, literal([])), ...answered("reason")],
          guide: guide`When an awaited case can never end, such as this escalation itself, submit CloseRequest with the final answer in reason: it closes the escalation from awaiting and tells the lead.`,
        }),
      ]
    : [];

  return protocol(name, {
    states: allowDelegation
      ? [
          "open",
          "talking",
          "checking-delegation",
          "checking-brief",
          "waiting-on-you",
          "closing",
          "closed",
        ]
      : opts.notifyLead
        ? ["open", "talking", "awaiting", "checking-brief", "waiting-on-you", "closing", "closed"]
        : ["open", "talking", "checking-brief", "waiting-on-you", "closing", "closed"],
    start: "open",
    final: ["closed"],
    ...(opts.notifyLead ? {} : { standing: ["talking"] }),
    ...(upcaster === undefined ? {} : { upcaster }),
    data,
    predecessor: { field: data.previousCase },
    roleViews: [roleView(topic, "lineage", { includePredecessor: true })],
    children: [
      outcomeRef,
      ...(allowDelegation ? [delegationRef] : []),
      ...(opts.notifyLead ? [] : [holdRef]),
      clarityJudgment.protocol,
    ],
    steps: [
      step("start", { from: "open", to: "talking" }),
      step("exchange", {
        from: "talking",
        to: "talking",
        ...standing,
        needs: [answer(chiefOfStaff, talking, ["Note", "Reply"])],
        then: [append(data.notes, fromAnswer("understood")), ...answered("understood")],
        bound: exchanges,
        ...(opts.notifyLead
          ? {
              guide: guide`Use Reply only for an interim update while the escalation remains open. An open escalation blocks its parent outcome from closing; submit CloseRequest to deliver the final answer.`,
            }
          : {}),
      }),
      ...decisionRoutes.map(({ decide, suffix, cls }) =>
        step(`decide-${suffix}`, {
          from: "talking",
          to: "talking",
          ...standing,
          needs: [answer([user, chiefOfStaff], talking, [decide]), authorize(cls)],
          then: [
            recordDecisions(data.decisions, {
              operation: fromAnswer("operation"),
              outcome: fromAnswer("outcome"),
              class: cls.name,
            }),
          ],
          bound: exchanges,
        }),
      ),
      step("order-outcome", {
        from: "talking",
        to: "talking",
        ...standing,
        needs: [answer(chiefOfStaff, talking, ["Order"])],
        then: [
          openChild(outcomeRef, {
            for: lead,
            seatScopeFrom: "project",
            data: {
              project: fromAnswer("project"),
              title: fromAnswer("title"),
              doneWhen: fromAnswer("doneWhen"),
              subtraction: fromAnswer("subtraction"),
            },
          }),
          ...(opts.notifyLead ? [set(esc.orderedProject, esc.project)] : []),
          recordDecisions(data.decisions),
          ...answered("title"),
        ],
        bound: exchanges,
      }),
      ...delegationSteps,
      ...holdSteps,
      ...awaitSteps,
      ...decisionRoutes.map(({ ask, suffix, cls }) =>
        step(`ask-${suffix}`, {
          from: "talking",
          to: "checking-brief",
          ...standing,
          needs: [answer(chiefOfStaff, talking, [ask])],
          then: [
            set(data.pendingOperation, fromAnswer("operation")),
            set(data.pendingDecisionClass, cls.name),
            set(data.pendingBrief, fromAnswer("brief")),
            set(data.pendingAsk, cause.fact),
            openChild(clarityJudgment.protocol, {
              for: reviewer,
              data: {
                question: CLARITY_QUESTION_ID,
                questionVersion: CLARITY_QUESTION_VERSION,
                outcomes: [...clarityJudgment.outcomes],
                input: fromAnswer("brief"),
                subject: cause.fact,
              },
            }),
          ],
          bound: exchanges,
        }),
      ),
      step(BRIEF_CLEAR_STEP_NAME, {
        from: "checking-brief",
        to: "waiting-on-you",
        needs: [
          childrenEndedIn(clarityJudgment.protocol, "settled-yes", {
            where: { childField: "subject", parentField: data.pendingAsk },
            allowEmpty: false,
          }),
        ],
        then: [emit(askBrief, { to: user, payload: { brief: data.pendingBrief } })],
      }),
      step("brief-unclear", {
        from: "checking-brief",
        to: "talking",
        needs: [
          childrenEndedIn(clarityJudgment.protocol, "settled-missing", {
            where: { childField: "subject", parentField: data.pendingAsk },
            allowEmpty: false,
          }),
        ],
      }),
      step("user-answers", {
        from: "waiting-on-you",
        to: "talking",
        needs: [answer(user, waitingAnswer, ["UserReply"])],
        then: [
          append(data.notes, fromAnswer("reply")),
          emit(conversationAnswered, {
            to: chiefOfStaff,
            payload: { title: data.title, said: fromAnswer("reply") },
          }),
        ],
      }),
      step("resolve-pending-decision", {
        from: "waiting-on-you",
        to: "talking",
        needs: [
          answer([user, chiefOfStaff], waitingAnswer, ["ResolveDecision"]),
          authorize.fromField(data.pendingDecisionClass, decisionClasses),
        ],
        then: [
          recordDecisions(data.decisions, {
            operation: data.pendingOperation,
            outcome: fromAnswer("outcome"),
            class: data.pendingDecisionClass,
          }),
        ],
      }),
      step("begin-close", {
        from: "talking",
        to: "closing",
        ...standing,
        needs: [answer([user, chiefOfStaff], talking, ["CloseRequest"])],
        ...(opts.notifyLead
          ? {
              then: answered("reason"),
              guide: guide`Submit CloseRequest with the final answer or decision in reason to notify the lead and close the escalation in one step so the parent outcome can close.`,
            }
          : {}),
      }),
      step("reopen-close", {
        from: "closing",
        to: "talking",
        needs: [answer([user, chiefOfStaff], reopenRequest)],
        bound: exchanges,
      }),
      step("finish", {
        from: "closing",
        to: "closed",
        needs: [childrenEnded({ allowEmpty: true })],
      }),
    ],
  });
}

// A conversation's talking is standing (ADR 0095); an escalation's talking is the chief of staff's,
// because the lead's outcome waits on it. The host moves open and the checking states (ADR 0103).
const dialogTurns = (talking: Turn): Readonly<Record<string, Turn>> => ({
  open: "system",
  talking,
  "checking-brief": "system",
  "waiting-on-you": ["user"],
  closing: ["user", "chief-of-staff"],
});
export const CONVERSATION_TURNS: Readonly<Record<string, Turn>> = {
  ...dialogTurns("system"),
  "checking-delegation": "system",
};
export const ESCALATION_TURNS: Readonly<Record<string, Turn>> = {
  ...dialogTurns(["chief-of-staff"]),
  awaiting: "system",
};

export function conversationProtocol(opts: ConversationProtocolOptions): AnyProtocol {
  return buildDialogProtocol(
    CONVERSATION_PROTOCOL_NAME,
    opts.federation === true ? federatedConversationData : conversationData,
    {
      ...opts,
      notifyLead: false,
    },
    conversationUpcaster.id,
  );
}

export function escalationProtocol(opts: ConversationProtocolOptions): AnyProtocol {
  return buildDialogProtocol(
    ESCALATION_PROTOCOL_NAME,
    escalationData,
    {
      ...opts,
      notifyLead: true,
    },
    escalationUpcaster.id,
  );
}
