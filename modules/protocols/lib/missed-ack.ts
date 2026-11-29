import {
  answer,
  contract,
  engine,
  fields,
  fromAnswer,
  protocol,
  set,
  step,
  t,
  type AnyMessageKind,
  type AnyProtocol,
  type AnyRole,
  type MessageDecl,
  type SpecAckDecl,
} from "telar/spec";
import { ENGINEERING_TEXT_MAX, MISSED_ACK } from "../../messages/index.ts";

const nonEmpty = t.string({ nonEmpty: true });
const note = t.string({ nonEmpty: true, maxLength: ENGINEERING_TEXT_MAX, audience: "agent" });
const data = fields({
  message: nonEmpty,
  messageKind: nonEmpty,
  toRole: nonEmpty,
  note: engine(t.optional(note), { allowFromParentEffect: false }),
});
const handled = contract(
  "missed-ack-answer",
  t.tagged("Handled", {
    note: t.string({
      nonEmpty: true,
      maxLength: ENGINEERING_TEXT_MAX,
      audience: "agent",
      description: "How the missed acknowledgement was handled",
    }),
  }),
);

export function missedAckProtocol({
  messages,
  overrides,
  protocolAcks,
  findRole,
}: {
  readonly messages: readonly AnyMessageKind[];
  readonly overrides: Readonly<Record<string, MessageDecl>>;
  readonly protocolAcks: readonly SpecAckDecl[];
  readonly findRole: (name: string) => AnyRole;
}): AnyProtocol {
  const responsible = new Set<string>();
  function collectAck(ack: SpecAckDecl): void {
    if (ack.kind === "none") return;
    for (const action of ack.onMiss) {
      if (action.kind === "open" && action.protocol === MISSED_ACK.name)
        responsible.add(action.forRole);
    }
  }
  const builtIn = new Set(messages.map(({ name }) => name));
  for (const { name, ack } of messages) {
    const override = overrides[name];
    if (override !== undefined) collectAck(override.ack);
    else if (ack.kind !== "none") {
      for (const action of ack.onMiss) {
        if (action.kind === "open-on-miss" && action.protocol.name === MISSED_ACK.name) {
          responsible.add(action.forRole.name);
        }
      }
    }
  }
  for (const [name, message] of Object.entries(overrides)) {
    if (!builtIn.has(name)) collectAck(message.ack);
  }
  for (const ack of protocolAcks) collectAck(ack);
  const [first, ...rest] = [...responsible].map(findRole);
  if (first === undefined) {
    throw new Error("missed-ack protocol requires at least one miss policy opening missed-ack");
  }

  return protocol(MISSED_ACK.name, {
    states: ["open", "handling", "closed"],
    start: "open",
    final: ["closed"],
    data,
    steps: [
      step("start", { from: "open", to: "handling" }),
      step("handle", {
        from: "handling",
        to: "closed",
        needs: [answer([first, ...rest], handled)],
        then: [set(data.note, fromAnswer("note"))],
      }),
    ],
  });
}
