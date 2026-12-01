import {
  answer,
  append,
  authorize,
  bound,
  cause,
  childrenEnded,
  childrenEndedIn,
  emit,
  fromAnswer,
  openChild,
  protocol,
  protocolRef,
  roleView,
  set,
  step,
  type AnyProtocol,
} from "telar/spec";
import { CLARITY_QUESTION_ID, CLARITY_QUESTION_VERSION, clarityJudgment } from "./clarity.ts";
import {
  askBrief,
  conversationAnswered,
  conversationData as data,
  decisionRoutes,
  reopenRequest,
  talkingAnswer,
  waitingAnswer,
} from "./conversation-contracts.ts";
import { chiefOfStaff, decisionClasses, lead, reviewer, user } from "./roles.ts";

export const CONVERSATION_PROTOCOL_NAME = "conversation";
export const BRIEF_CLEAR_STEP_NAME = "brief-clear";

const outcomeRef = protocolRef("outcome");
// Reaches only lead seats on the conversation's scope. An escalation conversation takes the
// escalating outcome's project as its scope, so its lead sees each answer as unread work.
const answered = (said: string) =>
  emit(conversationAnswered, { to: lead, payload: { title: data.title, said: fromAnswer(said) } });

export function conversationProtocol(opts: {
  readonly defaultMaxExchanges: number;
  readonly areaMaxExchanges: Readonly<Record<string, number>>;
  readonly projectIds: readonly string[];
}): AnyProtocol {
  const talking = talkingAnswer(opts.projectIds);
  const exchanges = bound("exchanges", {
    max: opts.defaultMaxExchanges,
    ...(Object.keys(opts.areaMaxExchanges).length > 0
      ? { byField: { field: data.area, values: opts.areaMaxExchanges } }
      : {}),
    onLimit: chiefOfStaff,
  });

  return protocol(CONVERSATION_PROTOCOL_NAME, {
    states: ["open", "talking", "checking-brief", "waiting-on-you", "closing", "closed"],
    start: "open",
    final: ["closed"],
    data,
    predecessor: { field: data.previousCase },
    roleViews: [roleView(chiefOfStaff, "lineage", { includePredecessor: true })],
    children: [outcomeRef, clarityJudgment.protocol],
    steps: [
      step("start", { from: "open", to: "talking" }),
      step("exchange", {
        from: "talking",
        to: "talking",
        needs: [answer(chiefOfStaff, talking, ["Note", "Reply"])],
        then: [append(data.notes, fromAnswer("understood")), answered("understood")],
        bound: exchanges,
      }),
      ...decisionRoutes.map(({ decide, suffix, cls }) =>
        step(`decide-${suffix}`, {
          from: "talking",
          to: "talking",
          needs: [answer([user, chiefOfStaff], talking, [decide]), authorize(cls)],
          then: [
            append(data.decisions, {
              operation: fromAnswer("operation"),
              outcome: fromAnswer("outcome"),
              rationale: fromAnswer("rationale"),
              class: cls.name,
            }),
          ],
          bound: exchanges,
        }),
      ),
      step("order-outcome", {
        from: "talking",
        to: "talking",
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
              governingDecisions: data.decisions,
              escapes: fromAnswer("escapes"),
            },
          }),
          answered("title"),
        ],
        bound: exchanges,
      }),
      ...decisionRoutes.map(({ ask, suffix, cls }) =>
        step(`ask-${suffix}`, {
          from: "talking",
          to: "checking-brief",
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
        then: [append(data.notes, fromAnswer("reply"))],
      }),
      step("resolve-pending-decision", {
        from: "waiting-on-you",
        to: "talking",
        needs: [
          answer([user, chiefOfStaff], waitingAnswer, ["ResolveDecision"]),
          authorize.fromField(data.pendingDecisionClass, decisionClasses),
        ],
        then: [
          append(data.decisions, {
            operation: data.pendingOperation,
            outcome: fromAnswer("outcome"),
            rationale: fromAnswer("rationale"),
            class: data.pendingDecisionClass,
          }),
        ],
      }),
      step("begin-close", {
        from: "talking",
        to: "closing",
        needs: [answer([user, chiefOfStaff], talking, ["CloseRequest"])],
        then: [answered("reason")],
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
