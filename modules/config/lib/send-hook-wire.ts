import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { GuildRoleSchema } from "../../primitives/index.ts";
import type { SendHookInput, SendVerdict } from "./schema.ts";

const NE = Schema.NonEmptyString;
const opt = Schema.optionalKey;
const tag = Schema.TaggedStruct;
const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;

export type SendHookSubjectWire =
  | { readonly _tag: "Message"; readonly message: string; readonly messageKind: string }
  | { readonly _tag: "Draft"; readonly shape: string; readonly variant?: string };

export interface SendHookArgsWire {
  readonly subject: SendHookSubjectWire;
  readonly case: {
    readonly id: string;
    readonly protocol: string;
    readonly project?: string;
    readonly scope?: string;
  };
  readonly toRole: string;
  readonly seat: {
    readonly id: string;
    readonly role: string;
    readonly labels: Readonly<Record<string, string>>;
  };
  readonly rendered: string;
}

export const SendHookArgsWireSchema: Schema.Codec<SendHookArgsWire> = Schema.Struct({
  subject: Schema.Union([
    tag("Message", { message: NE, messageKind: NE }),
    tag("Draft", { shape: NE, variant: opt(NE) }),
  ]),
  case: Schema.Struct({
    id: NE,
    protocol: NE,
    project: opt(NE),
    scope: opt(NE),
  }),
  toRole: NE,
  seat: Schema.Struct({
    id: NE,
    role: NE,
    labels: Schema.Record(Schema.String, Schema.String),
  }),
  rendered: Schema.String,
});

export type SendVerdictWire =
  | { readonly allow: true }
  | { readonly allow: false; readonly reason: string };

export const SendVerdictWireSchema: Schema.Codec<SendVerdictWire> = Schema.Union([
  Schema.Struct({ allow: Schema.Literal(true) }),
  Schema.Struct({ allow: Schema.Literal(false), reason: NE }),
]);

export const SendVerdictSchema: Schema.Codec<SendVerdict> = Schema.Union([
  tag("Allow", {}),
  tag("Deny", { reason: NE }),
]);

const decodeArgs = Schema.decodeUnknownResult(SendHookArgsWireSchema);
const decodeVerdict = Schema.decodeUnknownResult(SendVerdictWireSchema);
const decodeTeamVerdict = Schema.decodeUnknownResult(SendVerdictSchema);
const decodeRole = Schema.decodeUnknownResult(GuildRoleSchema);

export function decodeSendHookArgsWire(
  raw: unknown,
): Result.Result<SendHookArgsWire, Schema.SchemaError> {
  return decodeArgs(raw, DECODE_OPTS);
}

export function decodeSendVerdictWire(
  raw: unknown,
): Result.Result<SendVerdictWire, Schema.SchemaError> {
  return decodeVerdict(raw, DECODE_OPTS);
}

export function decodeSendVerdict(raw: unknown): Result.Result<SendVerdict, Schema.SchemaError> {
  return decodeTeamVerdict(raw, DECODE_OPTS);
}

export function toTeam(args: SendHookArgsWire): Result.Result<SendHookInput, Schema.SchemaError> {
  const toRole = decodeRole(args.toRole);
  if (Result.isFailure(toRole)) return Result.fail(toRole.failure);
  const seatRole = decodeRole(args.seat.role);
  if (Result.isFailure(seatRole)) return Result.fail(seatRole.failure);
  return Result.succeed({
    subject:
      args.subject["_tag"] === "Message"
        ? { _tag: "Message", messageKind: args.subject.messageKind }
        : { _tag: "Draft", shape: args.subject.shape },
    case: {
      id: args.case.id,
      protocol: args.case.protocol,
      ...(args.case.project !== undefined ? { project: args.case.project } : {}),
      ...(args.case.scope !== undefined ? { scope: args.case.scope } : {}),
    },
    toRole: toRole.success,
    seat: {
      id: args.seat.id,
      role: seatRole.success,
      labels: args.seat.labels,
    },
    rendered: args.rendered,
  });
}

export function toWire(verdict: SendVerdict): Result.Result<SendVerdictWire, Schema.SchemaError> {
  const candidate: unknown =
    verdict["_tag"] === "Allow" ? { allow: true } : { allow: false, reason: verdict.reason };
  return decodeVerdict(candidate, DECODE_OPTS);
}
