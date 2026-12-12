import {
  answer,
  bound,
  casesEnded,
  caseRef,
  fields,
  fromAnswer,
  guide,
  openChild,
  protocol,
  protocolRef,
  set,
  step,
  t,
  type AnyProtocol,
} from "telar/spec";
import { holdAnswer } from "./conversation-contracts.ts";
import { chiefOfStaff, lead } from "./roles.ts";
import type { Turn } from "./turns.ts";

export const HOLD_PROTOCOL_NAME = "hold";
/** How many times the chief may hold one note again before it must order or drop it. */
const MAX_REHOLDS = 10;

const conversationRef = protocolRef("conversation");
const outcomeRef = protocolRef("outcome");

const nonEmpty = t.string({ nonEmpty: true });
const data = fields({
  title: nonEmpty,
  note: nonEmpty,
  after: t.array(caseRef, { nonEmpty: true }),
});

// A held note waits on the trail for the cases it names. The host takes the due step on the pass
// that ends the last of them, and from then the chief of staff owes the hold until it orders the
// work, holds it again on new cases or drops it. The chief's Drop also ends a hold whose cases can
// never end, such as its own conversation.
/** The host moves holding once its cases end (Drop is optional there); due is the chief's (ADR 0121). */
export const HOLD_TURNS: Readonly<Record<string, Turn>> = {
  holding: "system",
  due: ["chief-of-staff"],
};

export function holdProtocol(projectIds: readonly string[]): AnyProtocol {
  const reply = holdAnswer(projectIds);
  const order = (tag: "Order" | "OrderPart") =>
    step(tag === "Order" ? "order" : "order-part", {
      from: "due",
      to: "ordered",
      needs: [answer(chiefOfStaff, reply, [tag])],
      then: [
        openChild(outcomeRef, {
          under: conversationRef,
          for: lead,
          seatScopeFrom: "project",
          data: {
            project: fromAnswer("project"),
            title: fromAnswer("title"),
            doneWhen: fromAnswer("doneWhen"),
            ...(tag === "OrderPart" ? { specRef: fromAnswer("specRef") } : {}),
            subtraction: fromAnswer("subtraction"),
          },
        }),
      ],
    });
  return protocol(HOLD_PROTOCOL_NAME, {
    states: ["holding", "due", "ordered", "dropped"],
    start: "holding",
    final: ["ordered", "dropped"],
    data,
    display: {
      title: guide`${data.title}`,
      fields: [data.note, data.after],
    },
    guide: guide`Holds a note until every case it names has ended, then owes the chief of staff its next act.`,
    steps: [
      step("due", {
        from: "holding",
        to: "due",
        needs: [casesEnded({ field: data.after })],
      }),
      step("drop", {
        from: "holding",
        to: "dropped",
        optional: true,
        needs: [answer(chiefOfStaff, reply, ["Drop"])],
      }),
      order("Order"),
      order("OrderPart"),
      step("rehold", {
        from: "due",
        to: "holding",
        needs: [answer(chiefOfStaff, reply, ["Hold"])],
        then: [set(data.after, fromAnswer("after"))],
        bound: bound("reholds", { max: MAX_REHOLDS, onLimit: chiefOfStaff }),
      }),
      step("drop-due", {
        from: "due",
        to: "dropped",
        needs: [answer(chiefOfStaff, reply, ["Drop"])],
      }),
    ],
  });
}
