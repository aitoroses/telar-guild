import {
  answer,
  bound,
  childrenEnded,
  contract,
  emit,
  fields,
  fromAnswer,
  guide,
  openChild,
  protocol,
  protocolRef,
  step,
  t,
  type AnyProtocol,
} from "telar/spec";
import { AreaOpenedMessageKind } from "../../messages/index.ts";
import { CONVERSATION_PROTOCOL_NAME } from "./conversation.ts";
import { AREA_PROTOCOL_NAME, area, chiefOfStaff, topic } from "./roles.ts";
import { scheduleFields } from "./schedule.ts";
import type { Turn } from "./turns.ts";

const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });

const MAX_TOPICS_PER_AREA = 500;

const openAnswer = contract(
  "area-answer",
  t.union({
    OpenTopic: {
      kind: t.enum(["subject", "person", "ritual"], {
        audience: "agent",
        description:
          "Topic kind: subject (workstream/subject), person (1:1 person thread), or ritual (recurring review/status)",
      }),
      title: agentText("Short title of the topic"),
      doneWhen: agentText("Observable condition that closes the topic"),
      first: agentText("The User's first message on this topic, as they said it"),
      heard: t.optional(agentText("Trail fact id of the User's message this answer relays")),
    },
    CloseArea: { reason: agentText("Why the area ends") },
  }),
);

/** No area state is owed: open is standing, and the host moves opening and closing (ADR 0103). */
export const AREA_TURNS: Readonly<Record<string, Turn>> = {
  opening: "system",
  open: "system",
  closing: "system",
};

export function buildAreaProtocol({
  multiArea,
  policies = [],
}: {
  readonly multiArea: boolean;
  readonly policies?: Parameters<typeof scheduleFields>[0];
}): AnyProtocol {
  const areaData = fields({ area: t.string({ nonEmpty: true }), ...scheduleFields(policies) });
  const openers = multiArea ? ([area, chiefOfStaff] as const) : ([chiefOfStaff] as const);
  // The area's steps are optional, so nothing is owed on a fresh area. This message is what
  // spawns the seats that open its topics on the first pass.
  const told = multiArea ? ([area, chiefOfStaff] as const) : ([chiefOfStaff] as const);
  return protocol(AREA_PROTOCOL_NAME, {
    states: ["opening", "open", "closing", "closed"],
    start: "opening",
    final: ["closed"],
    standing: ["open"],
    data: areaData,
    display: {
      title: guide`Area ${areaData.area}`,
      fields: [areaData.area],
    },
    guide: guide`Owns one area's topics and conversations.`,
    children: [protocolRef(CONVERSATION_PROTOCOL_NAME)],
    steps: [
      step("start", {
        from: "opening",
        to: "open",
        then: told.map((to) =>
          emit(AreaOpenedMessageKind, { to, payload: { area: areaData.area } }),
        ),
      }),
      step("open-topic", {
        from: "open",
        to: "open",
        optional: true,
        needs: [answer(openers, openAnswer, ["OpenTopic"])],
        then: [
          openChild(protocolRef(CONVERSATION_PROTOCOL_NAME), {
            for: topic,
            data: {
              kind: fromAnswer("kind"),
              area: areaData.area,
              title: fromAnswer("title"),
              doneWhen: fromAnswer("doneWhen"),
              first: fromAnswer("first"),
              notes: [],
            },
          }),
        ],
        bound: bound("topics", { max: MAX_TOPICS_PER_AREA, onLimit: chiefOfStaff }),
        guide: guide`Open a topic when the User asks for one or a need has no home. Set kind to "subject" (workstream/subject), "person" (1:1 person thread), or "ritual" (recurring review/status), write the User's words as first, and name their message in heard when you relay it.`,
      }),
      step("begin-close", {
        from: "open",
        to: "closing",
        optional: true,
        needs: [answer(chiefOfStaff, openAnswer, ["CloseArea"])],
      }),
      step("finish", {
        from: "closing",
        to: "closed",
        needs: [childrenEnded({ allowEmpty: true })],
      }),
    ],
  });
}

export const areaProtocol: AnyProtocol = buildAreaProtocol({ multiArea: true });
