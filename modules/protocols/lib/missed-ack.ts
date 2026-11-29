import * as Schema from "effect/Schema";
import { PersonText } from "../../messages/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import * as B from "./builder.ts";
import {
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import type { LowerSchemaOptions } from "./lower-schema.ts";
import { guildRoleName } from "./roles.ts";
import type { ProtocolDecl } from "./types.ts";

const NE = Schema.NonEmptyString;
const THEN = "then" as const;

export const MISSED_ACK_FIELD_TABLE: ProtocolFieldTable = Object.freeze({
  message: { owner: "caller", schema: NE },
  messageKind: { owner: "caller", schema: NE },
  toRole: { owner: "caller", schema: NE },
  note: {
    owner: "engine",
    schema: PersonText,
    optional: true,
    allowFromParentEffect: false,
  },
});

export function compileMissedAckFields(options?: LowerSchemaOptions): CompiledProtocolFields {
  return compileProtocolFieldTable(MISSED_ACK_FIELD_TABLE, options);
}

export function missedAckProtocol(
  compiledFields: CompiledProtocolFields,
  responsible: GuildRole = "chief-of-staff",
): ProtocolDecl {
  const [open, handling, closed] = [
    B.stateName("open"),
    B.stateName("handling"),
    B.stateName("closed"),
  ];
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
        needs: [B.answerNeed([guildRoleName(responsible)], B.schemaName("missed-ack-answer"))],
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
