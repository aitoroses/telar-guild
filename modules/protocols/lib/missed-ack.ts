import * as Schema from "effect/Schema";
import { EngineeringText } from "../../messages/index.ts";
import * as B from "./builder.ts";
import {
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import type { LowerSchemaOptions } from "./lower-schema.ts";
import type { ProtocolDecl, RoleName, SpecAckDecl } from "./types.ts";

const NE = Schema.NonEmptyString;
const THEN = "then" as const;

export const MISSED_ACK_FIELD_TABLE: ProtocolFieldTable = Object.freeze({
  message: { owner: "caller", schema: NE },
  messageKind: { owner: "caller", schema: NE },
  toRole: { owner: "caller", schema: NE },
  note: {
    owner: "engine",
    schema: EngineeringText,
    optional: true,
    allowFromParentEffect: false,
  },
});

export function compileMissedAckFields(options?: LowerSchemaOptions): CompiledProtocolFields {
  return compileProtocolFieldTable(MISSED_ACK_FIELD_TABLE, options);
}

function collectMissedAckRoles(acks: readonly SpecAckDecl[]): readonly [RoleName, ...RoleName[]] {
  const roles = new Set<RoleName>();
  for (const ack of acks) {
    if (ack.kind === "none") continue;
    for (const action of ack.onMiss) {
      if (action.kind === "open" && action.protocol === "missed-ack") {
        roles.add(B.roleName(action.forRole));
      }
    }
  }
  const [first, ...rest] = roles;
  if (first === undefined) {
    throw new Error("missed-ack protocol requires at least one miss policy opening missed-ack");
  }
  return [first, ...rest];
}

export function missedAckProtocol(
  compiledFields: CompiledProtocolFields,
  acks: readonly SpecAckDecl[],
): ProtocolDecl {
  const [open, handling, closed] = [
    B.stateName("open"),
    B.stateName("handling"),
    B.stateName("closed"),
  ];
  const answerRoles = collectMissedAckRoles(acks);
  return B.protocolDecl({
    states: [open, handling, closed],
    start: open,
    final: [closed],
    data: B.schemaName("missed-ack-data"),
    openData: B.schemaName("missed-ack-open-data"),
    engineManagedFields: compiledFields.engineManagedFields,
    steps: [
      B.stepDecl({ name: B.stepName("start"), from: open, to: handling }),
      B.stepDecl({
        name: B.stepName("handle"),
        from: handling,
        to: closed,
        needs: [B.answerNeed(answerRoles, B.schemaName("missed-ack-answer"))],
        [THEN]: [
          {
            kind: "record-data",
            mode: "set",
            targetField: "note",
            fromAnswerField: "note",
          },
        ],
      }),
    ],
  });
}
