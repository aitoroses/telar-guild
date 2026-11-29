import {
  msg,
  openOnMiss,
  protocolRef,
  redeliver,
  type AnyRole,
  type MissActionDef,
  type ProtocolRef,
} from "telar/spec";

export const HOUR_MS = 3_600_000;
export const MISSED_ACK: ProtocolRef<"missed-ack"> = protocolRef("missed-ack");

export function defaultMissPolicy(responsible: AnyRole): readonly [MissActionDef, MissActionDef] {
  return [
    redeliver(),
    openOnMiss(MISSED_ACK, {
      for: responsible,
      data: { message: msg.id, messageKind: msg.kind, toRole: msg.toRole },
    }),
  ];
}
