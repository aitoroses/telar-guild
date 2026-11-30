import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  PluginCallError,
  decodeSendHookArgs,
  decodeSendVerdict,
  defineInstallation,
  type AdmissionProblem,
  type DeclareFrame,
  type DefinedInstallation,
  type InstallationCallReply,
  type InstallationTest,
  type NetworkGrantDecl,
  type ProcessGrantDecl,
  type Seating,
  type SendHookArgs,
  type SendVerdict as SendVerdictWire,
  type TelarSpecV1,
} from "telar/spec";
import { judgmentAccuracy } from "telar/std";
import {
  AccountConfigSchema,
  AreaConfigSchema,
  GuildOpeningSchema,
  ProjectDraftSchema,
  ScopedSettingsSchema,
  admitGuildConfig,
  checkGuildConfig,
  type AccountConfig,
  type AdmittedGuildConfig,
  type AreaConfig,
  type ConfigPathSegment,
  type ConfigValidationError,
  type GuildOpening,
  type ProjectDraft,
  type ScopedSettings,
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
  guildInstallation,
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
  readonly seating?: Seating;
  readonly initialCases?: readonly GuildOpening[];
  readonly grants?: GuildGrantOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
  readonly defaults?: ScopedSettings;
  readonly accounts?: readonly AccountConfig[];
  readonly areas?: readonly AreaConfig[];
  readonly projects?: readonly ProjectDraft[];
}

/** telar's `open` input for one opening; `telar host` opens each once, keyed by its content. */
export interface OpeningInput {
  readonly kind: "open";
  readonly protocol: "conversation" | "outcome";
  readonly scope?: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/**
 * What `guild.config` returns: the team's openings move to `openings` and `initialCases` holds
 * telar's inputs for them. A configuration that failed team admission carries no spec;
 * `install:admit` names the problem.
 */
export type GuildHostConfig = Omit<GuildHostConfigInput, "initialCases"> & {
  readonly openings?: unknown;
  readonly initialCases?: readonly OpeningInput[];
  readonly spec?: TelarSpecV1;
};

const opt = Schema.optionalKey;

// Names a telar/spec type in the generated declarations. telar and admitHostConfig admit the value.
function telarType<T>(name: string): Schema.Decoder<T> {
  return Schema.declare<T>((value: unknown): value is T => value !== undefined, {
    identifier: name,
  });
}

/** What a team writes in `guild.config(...)`. `installation.d.mts` is generated from it. */
export const GuildHostConfigInputSchema: Schema.Decoder<GuildHostConfigInput> = Schema.Struct({
  name: Schema.String,
  seating: opt(telarType<Seating>("Seating")),
  initialCases: opt(Schema.Array(GuildOpeningSchema)),
  grants: opt(
    Schema.Struct({
      builderPushBranches: opt(Schema.Array(Schema.String)),
      githubApi: opt(telarType<NetworkGrantDecl>("NetworkGrantDecl")),
      extraProcess: opt(Schema.Array(telarType<ProcessGrantDecl>("ProcessGrantDecl"))),
    }),
  ),
  checks: opt(Schema.Struct({ command: opt(Schema.Array(Schema.String)) })),
  pollIntervalMs: opt(Schema.Int),
  defaults: opt(ScopedSettingsSchema),
  accounts: opt(Schema.Array(AccountConfigSchema)),
  areas: opt(Schema.Array(AreaConfigSchema)),
  projects: opt(Schema.Array(ProjectDraftSchema)),
});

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

const DEFAULT_PACK_AREA = "default";
const DEFAULT_PACK_PROJECT = "demo";

function conversationScenario(area: string): Readonly<Record<string, unknown>> {
  return {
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
            area,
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
  };
}

function outcomeScenario(id: string, project: string): Readonly<Record<string, unknown>> {
  return {
    format: "telar.scenario/1",
    id,
    title: "Outcome order enters designing and owes a builder design",
    steps: [
      {
        input: {
          kind: "open",
          protocol: "outcome",
          data: {
            project,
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
  };
}

/** The pack proves the team's own configuration: its first area and every project it declares. */
function packScenarios(config: GuildHostConfig): readonly Readonly<Record<string, unknown>>[] {
  const projects = config.projects ?? [];
  const outcomes =
    projects.length === 0
      ? [outcomeScenario("guild/pack-outcome-order", DEFAULT_PACK_PROJECT)]
      : projects.map((p) => outcomeScenario(`guild/pack-outcome-${p.id}`, p.id));
  return [conversationScenario(config.areas?.[0]?.id ?? DEFAULT_PACK_AREA), ...outcomes];
}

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

function openingInput(opening: GuildOpening): OpeningInput {
  return "area" in opening
    ? {
        kind: "open",
        protocol: "conversation",
        data: {
          kind: "subject",
          area: opening.area,
          title: opening.title,
          doneWhen: opening.question,
          notes: [],
        },
      }
    : {
        kind: "open",
        protocol: "outcome",
        scope: opening.project,
        data: {
          project: opening.project,
          title: opening.title,
          doneWhen: opening.doneWhen,
          subtraction: opening.subtraction,
        },
      };
}

const decodeOpenings = Schema.decodeUnknownOption(Schema.Array(GuildOpeningSchema));

// telar hands an evaluated configuration back to `config` when it has no spec. There the team's
// openings already sit in `openings` and `initialCases` holds telar's inputs.
function normalizeHostConfig(options: GuildHostConfigInput | GuildHostConfig): GuildHostConfig {
  const openings: unknown = "openings" in options ? options.openings : options.initialCases;
  const inputs = Option.getOrUndefined(decodeOpenings(openings))?.map(openingInput);
  return {
    name: options.name,
    ...(openings !== undefined ? { openings } : {}),
    ...(inputs !== undefined ? { initialCases: inputs } : {}),
    ...(options.seating !== undefined ? { seating: options.seating } : {}),
    ...(options.grants !== undefined ? { grants: options.grants } : {}),
    ...(options.checks !== undefined ? { checks: options.checks } : {}),
    ...(options.pollIntervalMs !== undefined ? { pollIntervalMs: options.pollIntervalMs } : {}),
    ...(options.defaults !== undefined ? { defaults: options.defaults } : {}),
    ...(options.accounts !== undefined ? { accounts: options.accounts } : {}),
    ...(options.areas !== undefined ? { areas: options.areas } : {}),
    ...(options.projects !== undefined ? { projects: options.projects } : {}),
  };
}

function admitTeam(
  config: GuildHostConfig,
): Result.Result<AdmittedGuildConfig, readonly ConfigValidationError[]> {
  return admitGuildConfig({
    format: "telar-guild.config/1",
    seating: {},
    ...(config.defaults !== undefined ? { defaults: config.defaults } : {}),
    accounts: config.accounts ?? [],
    areas: config.areas ?? [],
    projects: config.projects ?? [],
    ...(config.openings !== undefined ? { initialCases: config.openings } : {}),
  });
}

function problemPath(path: readonly ConfigPathSegment[]): string {
  return path
    .map((segment, i) =>
      typeof segment === "number" ? `[${segment}]` : i === 0 ? segment : `.${segment}`,
    )
    .join("");
}

function teamSpec(config: GuildHostConfig): TelarSpecV1 {
  const team = admitTeam(config);
  if (Result.isFailure(team)) {
    throw new PluginCallError("INVALID_CONFIG", "the team configuration failed admission");
  }
  return applyHostGrants(guildInstallation(team.success), config.grants);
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

function admitHostConfig(config: GuildHostConfig): readonly AdmissionProblem[] {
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
  const team = admitTeam(config);
  if (Result.isFailure(team)) {
    for (const error of team.failure) {
      problems.push({ path: problemPath(error.path), message: error.reason, fix: error.fix });
    }
  }
  return problems;
}

const guildInstallationDef: DefinedInstallation<"guild", GuildHostConfigInput, GuildHostConfig> =
  defineInstallation({
    name: "guild",
    config: normalizeHostConfig,
    spec: teamSpec,
    pack: packScenarios,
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
export interface GuildInstallation {
  readonly name: "guild";
  readonly declare: DeclareFrame<"guild">;
  readonly config: (options: GuildHostConfigInput) => GuildHostConfig;
  readonly call: (frame: unknown) => InstallationCallReply;
}

/** `config` compiles the team's spec only once its configuration admits, so `install:admit` can refuse it. */
export const guild: GuildInstallation = Object.freeze({
  ...guildInstallationDef,
  config: (options: GuildHostConfigInput): GuildHostConfig => {
    const normalized = normalizeHostConfig(options);
    return Result.isFailure(admitTeam(normalized))
      ? normalized
      : guildInstallationDef.config(options);
  },
});
