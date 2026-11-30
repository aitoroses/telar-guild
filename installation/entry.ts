import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  PluginCallError,
  decodeSendHookArgs,
  decodeSendVerdict,
  defineInstallation,
  type AdmissionProblem,
  type ConfiguredInstallation,
  type DeclareFrame,
  type DefinedInstallation,
  type InstallationCallReply,
  type InstallationTest,
  type Seating,
  type SendHookArgs,
  type SendVerdict as SendVerdictWire,
  type TelarSpecV1,
} from "telar/spec";
import { judgmentAccuracy } from "telar/std";
import { guildSpec as compiledGuildSpec } from "virtual:guild-spec";
import {
  checkGuildConfig,
  type AdmittedGuildConfig,
  type SendHook,
  type SendHookInput,
  type SendVerdict,
} from "../modules/config/index.ts";
import { isGuildRole, type GuildRole } from "../modules/primitives/index.ts";
import {
  MajorityCheckArgsSchema,
  ScoreCheckArgsSchema,
  admitGuildGrants,
  composeGuildSendPolicy,
  majorityDecision,
  sameDecision,
  scoreDecision,
  type GuildGrantOptions,
} from "../modules/protocols/index.ts";
import {
  buildAckScenarios,
  buildConfigAdmissionScenarios,
  buildConfigScenarios,
  buildJudgmentConfigScenarios,
  buildJudgmentOverrideScenarios,
  buildJudgmentScenarios,
  buildMessagesScenarios,
  buildOutcomeCloseScenarios,
  buildOutcomeScenarios,
  buildOutcomeSplitScenarios,
  buildProbeScenarios,
  buildTracerScenarios,
  type NamedScenarioFile,
} from "../modules/scenarios/index.ts";
import { ackMeasures } from "../modules/queries/index.ts";
import { restrictBetaToLead } from "../scenarios/config/lead-only-send-hook.ts";

export interface GuildHostConfigInput {
  readonly name: string;
  readonly spec?: TelarSpecV1;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating?: Seating;
  readonly grants?: GuildGrantOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
}

export interface GuildHostConfigBase {
  readonly name: string;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating?: Seating;
  readonly grants?: GuildGrantOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
}

export type GuildHostConfig = ConfiguredInstallation<GuildHostConfigBase>;

const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;

const decodeMajorityArgs = Schema.decodeUnknownResult(MajorityCheckArgsSchema);
const decodeScoreArgs = Schema.decodeUnknownResult(ScoreCheckArgsSchema);

const DEFAULT_SEATING: Seating = {
  roles: {
    user: { manual: true },
    "chief-of-staff": { binding: "all" },
    lead: { binding: "scope" },
    builder: { binding: "scope" },
    architect: { binding: "case" },
    verifier: { binding: "case" },
    reviewer: { binding: "case" },
    maintainer: { binding: "all" },
  },
};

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

export const guildSpec: TelarSpecV1 = compiledGuildSpec;

export const SCENARIO_PACKS: readonly (() => readonly NamedScenarioFile[])[] = [
  buildTracerScenarios,
  buildMessagesScenarios,
  buildJudgmentScenarios,
  buildJudgmentOverrideScenarios,
  buildJudgmentConfigScenarios,
  buildOutcomeScenarios,
  buildOutcomeCloseScenarios,
  buildOutcomeSplitScenarios,
  buildAckScenarios,
  buildConfigScenarios,
  buildConfigAdmissionScenarios,
  buildProbeScenarios,
];

export function guildTests(): readonly InstallationTest[] {
  return SCENARIO_PACKS.flatMap((build) => build()).map(({ scenario, queryProofs }) =>
    queryProofs === undefined ? { scenario } : { scenario, proofs: queryProofs },
  );
}

function guildRole(role: string, path: string): GuildRole {
  if (isGuildRole(role)) return role;
  throw new PluginCallError("INVALID_INPUT", `${path}: ${role} is not a guild role`);
}

function toGuildSendInput(args: SendHookArgs): SendHookInput {
  const { subject } = args;
  const origin = subject["_tag"] === "Message" ? subject.origin : undefined;
  return {
    subject:
      subject["_tag"] === "Draft"
        ? { _tag: "Draft", shape: subject.shape }
        : {
            _tag: "Message",
            messageKind: subject.messageKind,
            ...(origin === undefined
              ? {}
              : {
                  origin:
                    origin["_tag"] === "Step"
                      ? origin
                      : {
                          _tag: "Seat",
                          seat: origin.seat,
                          role: guildRole(origin.role, "args.subject.origin.role"),
                        },
                }),
          },
    case: args.case,
    toRole: guildRole(args.toRole, "args.toRole"),
    seat: { ...args.seat, role: guildRole(args.seat.role, "args.seat.role") },
    rendered: args.rendered,
  };
}

function toWireVerdict(verdict: SendVerdict): SendVerdictWire {
  return decodeSendVerdict(
    verdict["_tag"] === "Allow" ? { allow: true } : { allow: false, reason: verdict.reason },
  );
}

const TEAM_SEND_HOOKS: Readonly<Record<string, SendHook>> = {
  "scenarios/config/lead-only-send-hook.ts#restrictBetaToLead": restrictBetaToLead,
};

let scenarioConfig: AdmittedGuildConfig | undefined;

function teamSendHook(): SendHook | undefined {
  const ref = scenarioConfig?.data.sendHook;
  if (ref === undefined) return undefined;
  const hook = TEAM_SEND_HOOKS[`${ref.module}#${ref.export}`];
  if (hook === undefined) {
    throw new PluginCallError(
      "MISSING_HOOK_EXPORT",
      `Send hook ${ref.module}#${ref.export} is not part of the guild installation`,
    );
  }
  return hook;
}

function normalizeHostConfig(options: GuildHostConfigInput): GuildHostConfigBase {
  return {
    name: options.name,
    ...(options.spec !== undefined ? { spec: options.spec } : {}),
    ...(options.initialCases !== undefined ? { initialCases: options.initialCases } : {}),
    ...(options.seating !== undefined ? { seating: options.seating } : {}),
    ...(options.grants !== undefined ? { grants: options.grants } : {}),
    ...(options.checks !== undefined ? { checks: options.checks } : {}),
    ...(options.pollIntervalMs !== undefined ? { pollIntervalMs: options.pollIntervalMs } : {}),
  };
}

function applyHostGrants(spec: TelarSpecV1, grants: GuildGrantOptions | undefined): TelarSpecV1 {
  if (
    grants === undefined ||
    typeof grants !== "object" ||
    grants === null ||
    Array.isArray(grants)
  ) {
    return spec;
  }
  const builderPushBranches: string[] = [];
  if (Array.isArray(grants.builderPushBranches)) {
    for (const branch of grants.builderPushBranches) {
      if (
        typeof branch === "string" &&
        branch.trim().length > 0 &&
        branch !== "main" &&
        !builderPushBranches.includes(branch)
      ) {
        builderPushBranches.push(branch);
      }
    }
  }
  const baseBuilder = spec.roster.grants["builder"];
  const baseStd = spec.roster.grants["telar.std"];
  return {
    ...spec,
    roster: {
      ...spec.roster,
      grants: {
        ...spec.roster.grants,
        builder: {
          ...baseBuilder,
          git: {
            repos: baseBuilder?.git?.repos ?? [],
            pushBranches: builderPushBranches,
          },
        },
        "telar.std": {
          ...baseStd,
          ...(grants.githubApi !== undefined ? { network: [grants.githubApi] } : {}),
          ...(grants.extraProcess !== undefined
            ? { process: [...(baseStd?.process ?? []), ...grants.extraProcess] }
            : {}),
        },
      },
    },
  };
}

function admitHostConfig(config: GuildHostConfigBase): readonly AdmissionProblem[] {
  const problems: AdmissionProblem[] = [];
  if (typeof config.name !== "string" || config.name.trim().length === 0) {
    problems.push({
      path: "name",
      message: "name must be a non-empty string",
      fix: "Set a non-empty string name in guild.config({ name: ... }).",
    });
  }
  if (
    config.pollIntervalMs !== undefined &&
    (typeof config.pollIntervalMs !== "number" ||
      !Number.isInteger(config.pollIntervalMs) ||
      config.pollIntervalMs <= 0)
  ) {
    problems.push({
      path: "pollIntervalMs",
      message: "pollIntervalMs must be a positive integer",
      fix: "Set pollIntervalMs to a positive integer in milliseconds or omit it.",
    });
  }
  problems.push(...admitGuildGrants(config.grants));
  return problems;
}

const guildInstallationDef: DefinedInstallation<
  "guild",
  GuildHostConfigInput,
  GuildHostConfigBase
> = defineInstallation({
  name: "guild",
  config: normalizeHostConfig,
  spec: (config) => applyHostGrants(guildSpec, config.grants),
  pack: () => PACK_SCENARIOS,
  test: guildTests,
  admit: admitHostConfig,
  seating: DEFAULT_SEATING,
  queries: [judgmentAccuracy, ackMeasures],
  fills: {
    "input:guild.config-check": (args) => {
      const checked = checkGuildConfig(args);
      if (Result.isFailure(checked)) {
        throw new PluginCallError(checked.failure.code, checked.failure.message);
      }
      scenarioConfig = checked.success.scenarioConfig ?? scenarioConfig;
      return { extensions: checked.success.extensions };
    },
    "check:guild.majority": (args) => {
      const decoded = decodeMajorityArgs(args, DECODE_OPTS);
      if (Result.isFailure(decoded)) {
        throw new PluginCallError("INVALID_INPUT", decoded.failure.message);
      }
      return { holds: sameDecision(majorityDecision(decoded.success), decoded.success.expect) };
    },
    "check:guild.score": (args) => {
      const decoded = decodeScoreArgs(args, DECODE_OPTS);
      if (Result.isFailure(decoded)) {
        throw new PluginCallError("INVALID_INPUT", decoded.failure.message);
      }
      return { holds: sameDecision(scoreDecision(decoded.success), decoded.success.expect) };
    },
    "hook:guild.send": (args) => {
      const input = toGuildSendInput(decodeSendHookArgs(args));
      return toWireVerdict(Effect.runSync(composeGuildSendPolicy(input, teamSendHook())));
    },
  },
});

export const declare: DeclareFrame<"guild"> = guildInstallationDef.declare;
export const call: (frame: unknown) => InstallationCallReply = guildInstallationDef.call;
export const guild: DefinedInstallation<"guild", GuildHostConfigInput, GuildHostConfigBase> =
  guildInstallationDef;
