import {
  answer,
  casesEnded,
  caseRef,
  contract,
  emit,
  fields,
  guide,
  protocol,
  step,
  t,
  type AnyProtocol,
} from "telar/spec";
import { NoteDueMessageKind } from "../../messages/index.ts";
import { chiefOfStaff } from "./roles.ts";
import type { Turn } from "./turns.ts";

export const HOLD_PROTOCOL_NAME = "hold";

const nonEmpty = t.string({ nonEmpty: true });
const data = fields({
  title: nonEmpty,
  note: nonEmpty,
  after: t.array(caseRef, { nonEmpty: true }),
});

const holdAnswer = contract(
  "hold-answer",
  t.union({
    Drop: {
      reason: t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Why the held note is dropped before the cases it names have ended",
      }),
    },
  }),
);

// A held note waits on the trail for the cases it names. No role owes anything on it: the host
// takes the due step on the pass that ends the last named case, which wakes the chief of staff.
// The chief's Drop ends a hold whose cases can never end, such as its own conversation.
/** The host moves holding once its cases end; Drop is optional (ADR 0103). */
export const HOLD_TURNS: Readonly<Record<string, Turn>> = { holding: "system" };

export function holdProtocol(): AnyProtocol {
  return protocol(HOLD_PROTOCOL_NAME, {
    states: ["holding", "due", "dropped"],
    start: "holding",
    final: ["due", "dropped"],
    data,
    display: {
      title: guide`${data.title}`,
      fields: [data.note, data.after],
    },
    guide: guide`Holds a note until every case it names has ended.`,
    steps: [
      step("due", {
        from: "holding",
        to: "due",
        needs: [casesEnded({ field: data.after })],
        then: [
          emit(NoteDueMessageKind, {
            to: chiefOfStaff,
            payload: { title: data.title, note: data.note, after: data.after },
          }),
        ],
      }),
      step("drop", {
        from: "holding",
        to: "dropped",
        optional: true,
        needs: [answer(chiefOfStaff, holdAnswer, ["Drop"])],
      }),
    ],
  });
}
