import * as Schema from "effect/Schema";
import { GuildRoleSchema, type GuildRole } from "../../primitives/index.ts";

const ID_RE = /^[a-z][a-z0-9-]*$/;
const IdentifierSchema = Schema.String.pipe(Schema.check(Schema.isPattern(ID_RE)));

export const SchemaRef: Schema.brand<Schema.String, "SchemaRef"> = IdentifierSchema.pipe(
  Schema.brand("SchemaRef"),
);
export type SchemaRef = typeof SchemaRef.Type;
export const schemaRef: (value: string) => SchemaRef = Schema.decodeUnknownSync(SchemaRef);

export const DurationMs: Schema.brand<typeof Schema.Int, "DurationMs"> = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  Schema.brand("DurationMs"),
);
export type DurationMs = typeof DurationMs.Type;
export const durationMs: (value: number) => DurationMs = Schema.decodeUnknownSync(DurationMs);

export const HOUR_MS = 3_600_000 as const;

export type MessageArgField = "id" | "kind" | "toRole" | "case";
export interface MessageArg {
  readonly $message: MessageArgField;
}
export const MessageArgSchema: Schema.Decoder<MessageArg> = Schema.Struct({
  $message: Schema.Literals(["id", "kind", "toRole", "case"]),
});

export type MissDataValue = MessageArg | { readonly $literal: unknown };
export const MissDataValueSchema: Schema.Decoder<MissDataValue> = Schema.Union([
  MessageArgSchema,
  Schema.Struct({ $literal: Schema.Unknown }),
]);

export type MissAction =
  | { readonly _tag: "Redeliver" }
  | {
      readonly _tag: "Open";
      readonly protocol: string;
      readonly forRole: GuildRole;
      readonly dataMap: Readonly<Record<string, MissDataValue>>;
    };
export const MissActionSchema: Schema.Decoder<MissAction> = Schema.Union([
  Schema.TaggedStruct("Redeliver", {}),
  Schema.TaggedStruct("Open", {
    protocol: IdentifierSchema,
    forRole: GuildRoleSchema,
    dataMap: Schema.Record(Schema.NonEmptyString, MissDataValueSchema),
  }),
]);

export type MissPolicy = readonly [MissAction, ...MissAction[]];
export const MissPolicySchema: Schema.Decoder<MissPolicy> = Schema.NonEmptyArray(MissActionSchema);

export interface NoAck {
  readonly kind: "none";
}
export const NoAckSchema: Schema.Codec<NoAck> = Schema.Struct({
  kind: Schema.Literal("none"),
});
export const NO_ACK: NoAck = Object.freeze({ kind: "none" });

export interface ReadAck {
  readonly kind: "read";
  readonly within: DurationMs;
  readonly onMiss: MissPolicy;
}
export interface AnswerAck {
  readonly kind: "answer";
  readonly shape: "ack" | SchemaRef;
  readonly within: DurationMs;
  readonly onMiss: MissPolicy;
}
export type AckDecl = NoAck | ReadAck | AnswerAck;

export const AckDeclSchema: Schema.Decoder<AckDecl> = Schema.Union([
  NoAckSchema,
  Schema.Struct({
    kind: Schema.Literal("read"),
    within: DurationMs,
    onMiss: MissPolicySchema,
  }),
  Schema.Struct({
    kind: Schema.Literal("answer"),
    shape: Schema.Union([Schema.Literal("ack"), SchemaRef]),
    within: DurationMs,
    onMiss: MissPolicySchema,
  }),
]);

export function defaultMissPolicy(responsible: GuildRole): MissPolicy {
  return [
    { _tag: "Redeliver" },
    {
      _tag: "Open",
      protocol: "missed-ack",
      forRole: responsible,
      dataMap: {
        message: { $message: "id" },
        messageKind: { $message: "kind" },
        toRole: { $message: "toRole" },
      },
    },
  ];
}
