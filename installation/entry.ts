import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { guildSpec as compiledGuildSpec } from "virtual:guild-spec";
import { decodeSendHookArgsWire, toTeam, toWire } from "../modules/config/index.ts";
import {
  MajorityCheckArgsSchema,
  ScoreCheckArgsSchema,
  evaluateGuildSendPolicy,
  majorityDecision,
  sameDecision,
  scoreDecision,
} from "../modules/protocols/index.ts";

export interface RoleSeatingOptions {
  readonly binding?: "all" | "scope" | "case";
  readonly manual?: boolean;
  readonly threadId?: string;
  readonly runner?: "bb" | "claude" | "claude-code";
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly options?: readonly string[];
}

export interface HostSeatingOptions {
  readonly runner?: "bb" | "claude" | "claude-code";
  readonly bbBin?: string;
  readonly claudeBin?: string;
  readonly project?: string;
  readonly parentThread?: string;
  readonly environment?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly options?: readonly string[];
  readonly roles?: Readonly<Record<string, RoleSeatingOptions>>;
}

export interface GuildHostConfigInput {
  readonly name: string;
  readonly spec?: Readonly<Record<string, unknown>>;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating?: HostSeatingOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
}

export interface GuildHostConfig {
  readonly name: string;
  readonly spec: Readonly<Record<string, unknown>>;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating: HostSeatingOptions & {
    readonly roles: Readonly<Record<string, RoleSeatingOptions>>;
  };
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
}

export interface DeclareFrame {
  readonly type: "declare";
  readonly v: 1;
  readonly name: "guild";
  readonly capabilities: readonly string[];
  readonly opens: readonly string[];
  readonly fills: readonly string[];
  readonly wraps: readonly string[];
}

const POINT_MAJORITY = "check:guild.majority";
const POINT_SCORE = "check:guild.score";
const POINT_SEND_HOOK = "hook:guild.send";
const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;

const decodeMajorityArgs = Schema.decodeUnknownResult(MajorityCheckArgsSchema);
const decodeScoreArgs = Schema.decodeUnknownResult(ScoreCheckArgsSchema);

const DEFAULT_ROLE_SEATING: Readonly<Record<string, RoleSeatingOptions>> = Object.freeze({
  user: Object.freeze({ manual: true }),
  "chief-of-staff": Object.freeze({ binding: "all" }),
  lead: Object.freeze({ binding: "scope" }),
  builder: Object.freeze({ binding: "scope" }),
  architect: Object.freeze({ binding: "case" }),
  verifier: Object.freeze({ binding: "case" }),
  reviewer: Object.freeze({ binding: "case" }),
  maintainer: Object.freeze({ binding: "all" }),
});

export const guildSpec: Readonly<Record<string, unknown>> = compiledGuildSpec;

export const declare: DeclareFrame = Object.freeze({
  type: "declare",
  v: 1,
  name: "guild",
  capabilities: [],
  opens: [],
  fills: [POINT_MAJORITY, POINT_SCORE, POINT_SEND_HOOK],
  wraps: [],
});

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return Predicate.isObject(value) && !Array.isArray(value);
}

function errorReply(id: string, code: string, message: string): Readonly<Record<string, unknown>> {
  return { type: "error", id, code, message: message.trim().length > 0 ? message : code };
}

export function call(frame: unknown): Readonly<Record<string, unknown>> {
  const id = isRecord(frame) && typeof frame["id"] === "string" ? frame["id"] : "unknown";
  if (!isRecord(frame) || frame["type"] !== "call") {
    const got = isRecord(frame) ? frame["type"] : typeof frame;
    return errorReply(id, "UNEXPECTED_FRAME", `Expected call frame, got ${String(got)}`);
  }
  if (frame["wrap"] === true) {
    return errorReply(id, "UNSUPPORTED_WRAP", "wrap calls are not supported");
  }
  const point = frame["point"];
  const args = frame["args"];
  if (point === POINT_MAJORITY) {
    const decoded = decodeMajorityArgs(args, DECODE_OPTS);
    if (Result.isFailure(decoded)) {
      return errorReply(id, "INVALID_INPUT", decoded.failure.message);
    }
    const holds = sameDecision(majorityDecision(decoded.success), decoded.success.expect);
    return { type: "answer", id, value: { holds } };
  }
  if (point === POINT_SCORE) {
    const decoded = decodeScoreArgs(args, DECODE_OPTS);
    if (Result.isFailure(decoded)) {
      return errorReply(id, "INVALID_INPUT", decoded.failure.message);
    }
    const holds = sameDecision(scoreDecision(decoded.success), decoded.success.expect);
    return { type: "answer", id, value: { holds } };
  }
  if (point === POINT_SEND_HOOK) {
    const wireArgs = decodeSendHookArgsWire(args);
    if (Result.isFailure(wireArgs)) {
      return errorReply(id, "INVALID_INPUT", wireArgs.failure.message);
    }
    const teamInput = toTeam(wireArgs.success);
    if (Result.isFailure(teamInput)) {
      return errorReply(id, "INVALID_INPUT", teamInput.failure.message);
    }
    const wireVerdict = toWire(evaluateGuildSendPolicy(teamInput.success));
    if (Result.isFailure(wireVerdict)) {
      return errorReply(id, "HOOK_ERROR", wireVerdict.failure.message);
    }
    return { type: "answer", id, value: wireVerdict.success };
  }
  return errorReply(id, "UNKNOWN_POINT", `Unsupported extension point ${String(point)}`);
}

export const guild: { readonly config: (options: GuildHostConfigInput) => GuildHostConfig } =
  Object.freeze({
    config(options: GuildHostConfigInput): GuildHostConfig {
      if (!isRecord(options) || typeof options.name !== "string" || options.name.length === 0) {
        throw new TypeError("guild.config requires a non-empty name");
      }
      const seating: HostSeatingOptions = options.seating ?? {};
      const customRoles = seating.roles ?? {};
      const roles: Record<string, RoleSeatingOptions> = {};
      for (const [role, defaults] of Object.entries(DEFAULT_ROLE_SEATING)) {
        const override = customRoles[role];
        roles[role] = override !== undefined ? { ...defaults, ...override } : { ...defaults };
      }
      for (const [role, entry] of Object.entries(customRoles)) {
        if (!(role in roles)) {
          roles[role] = { ...entry };
        }
      }
      return {
        name: options.name,
        spec: options.spec ?? guildSpec,
        ...(options.initialCases !== undefined ? { initialCases: options.initialCases } : {}),
        seating: { ...seating, roles },
        ...(options.checks !== undefined ? { checks: options.checks } : {}),
        ...(options.pollIntervalMs !== undefined ? { pollIntervalMs: options.pollIntervalMs } : {}),
      };
    },
  });
