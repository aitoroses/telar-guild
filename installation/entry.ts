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

const POINT_INSTALL_ADMIT = "install:admit";
const POINT_INSTALL_SPEC = "install:spec";
const POINT_INSTALL_PACK = "install:pack";
const POINT_MAJORITY = "check:guild.majority";
const POINT_SCORE = "check:guild.score";
const POINT_SEND_HOOK = "hook:guild.send";
const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;
const VALID_RUNNERS = new Set(["bb", "claude", "claude-code"]);
const VALID_BINDINGS = new Set(["all", "scope", "case"]);

interface AdmissionProblem {
  readonly path: string;
  readonly message: string;
  readonly fix: string;
}

const PACK_SCENARIOS: readonly Readonly<Record<string, unknown>>[] = Object.freeze([
  Object.freeze({
    format: "telar.scenario/1",
    id: "guild/pack-conversation-note",
    title: "Conversation accepts a chief-of-staff note and replays cleanly",
    steps: [
      {
        input: {
          kind: "open",
          protocol: "conversation",
          data: {
            kind: "subject",
            area: "default",
            title: "Pack conversation check",
            doneWhen: "Verified",
            notes: [],
          },
          as: "conv",
        },
      },
      {
        input: {
          kind: "bind-seat",
          binding: "all",
          role: "chief-of-staff",
          as: "cos",
        },
      },
      {
        input: {
          kind: "answer",
          case: "$conv",
          seat: "$cos",
          payload: { _tag: "Note", understood: "Pack conversation note verified." },
        },
        expect: {
          states: { $conv: "talking" },
        },
      },
    ],
  }),
  Object.freeze({
    format: "telar.scenario/1",
    id: "guild/pack-outcome-order",
    title: "Outcome order enters designing and owes a builder design",
    steps: [
      {
        input: {
          kind: "open",
          protocol: "outcome",
          data: {
            project: "demo",
            title: "Pack outcome check",
            doneWhen: "Tests pass",
            subtraction: "Remove obsolete stand-in helper.",
          },
          as: "ord",
        },
        expect: {
          states: { $ord: "designing" },
        },
      },
    ],
  }),
]);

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

function extractConfig(args: unknown): Readonly<Record<string, unknown>> | undefined {
  if (!isRecord(args)) return undefined;
  const config = args["config"];
  return isRecord(config) ? config : undefined;
}

function admitHostConfig(args: unknown): readonly AdmissionProblem[] {
  const config = extractConfig(args);
  if (config === undefined) {
    return [
      {
        path: "",
        message: "configuration must be an object",
        fix: "Export default guild.config({ name: ... }) from telar.config.ts.",
      },
    ];
  }
  const problems: AdmissionProblem[] = [];
  const name = config["name"];
  if (typeof name !== "string" || name.trim().length === 0) {
    problems.push({
      path: "name",
      message: "name must be a non-empty string",
      fix: "Set a non-empty string name in guild.config({ name: ... }).",
    });
  }
  const pollIntervalMs = config["pollIntervalMs"];
  if (
    pollIntervalMs !== undefined &&
    (typeof pollIntervalMs !== "number" || !Number.isInteger(pollIntervalMs) || pollIntervalMs <= 0)
  ) {
    problems.push({
      path: "pollIntervalMs",
      message: "pollIntervalMs must be a positive integer",
      fix: "Set pollIntervalMs to a positive integer in milliseconds or omit it.",
    });
  }
  const seating = config["seating"];
  if (seating !== undefined) {
    if (!isRecord(seating)) {
      problems.push({
        path: "seating",
        message: "seating must be an object",
        fix: "Pass a seating object or omit seating in guild.config(...).",
      });
    } else {
      const runner = seating["runner"];
      if (runner !== undefined && (typeof runner !== "string" || !VALID_RUNNERS.has(runner))) {
        problems.push({
          path: "seating.runner",
          message: `unknown runner ${JSON.stringify(runner)}`,
          fix: 'Use "bb", "claude", or "claude-code".',
        });
      }
      const roles = seating["roles"];
      if (roles !== undefined) {
        if (!isRecord(roles)) {
          problems.push({
            path: "seating.roles",
            message: "seating.roles must be an object",
            fix: "Map each role name to a role seating object.",
          });
        } else {
          for (const [role, entry] of Object.entries(roles)) {
            if (!isRecord(entry)) {
              problems.push({
                path: `seating.roles.${role}`,
                message: "role seating entry must be an object",
                fix: `Provide a role seating object for ${role}.`,
              });
              continue;
            }
            const binding = entry["binding"];
            if (
              binding !== undefined &&
              (typeof binding !== "string" || !VALID_BINDINGS.has(binding))
            ) {
              problems.push({
                path: `seating.roles.${role}.binding`,
                message: `unknown binding ${JSON.stringify(binding)}`,
                fix: 'Use "all", "scope", or "case".',
              });
            }
            const roleRunner = entry["runner"];
            if (
              roleRunner !== undefined &&
              (typeof roleRunner !== "string" || !VALID_RUNNERS.has(roleRunner))
            ) {
              problems.push({
                path: `seating.roles.${role}.runner`,
                message: `unknown runner ${JSON.stringify(roleRunner)}`,
                fix: 'Use "bb", "claude", or "claude-code".',
              });
            }
          }
        }
      }
    }
  }
  return problems;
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
  if (point === POINT_INSTALL_ADMIT) {
    return { type: "answer", id, value: admitHostConfig(args) };
  }
  if (point === POINT_INSTALL_SPEC) {
    const config = extractConfig(args);
    const spec = config !== undefined && isRecord(config["spec"]) ? config["spec"] : guildSpec;
    return { type: "answer", id, value: spec };
  }
  if (point === POINT_INSTALL_PACK) {
    return { type: "answer", id, value: PACK_SCENARIOS };
  }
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
