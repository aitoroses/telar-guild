import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  PluginCallError,
  decodeSendHookArgs,
  decodeSendVerdict,
  defineInstallation,
  mergeSeating,
  type AdmissionProblem,
  type DeclareFrame,
  type DefinedInstallation,
  type InstallationCallReply,
  type InstallationTest,
  type NetworkGrantDecl,
  type ProcessGrantDecl,
  type SendHookArgs,
  type SendVerdict as SendVerdictWire,
  type TelarSpecV1,
} from "telar/spec";
import { judgmentAccuracy, workViews } from "telar/std";
import {
  AccountConfigSchema,
  AreaConfigSchema,
  AreaId,
  GuildOpeningSchema,
  GuildSlotsConfigSchema,
  improvementFields,
  type ImprovementSettings,
  ProjectDraftSchema,
  RoutingRuleSchema,
  ScopedSettingsSchema,
  STRICT_DECODE,
  admitGuildConfig,
  checkGuildConfig,
  findInvalidProviderOptionKey,
  schemaIssueErrors,
  type AccountConfig,
  type AdmittedGuildConfig,
  type AreaConfig,
  type ConfigPathSegment,
  type ConfigValidationError,
  type GuildOpening,
  type GuildSlotsConfig,
  type ProjectDraft,
  type RoutingRule,
  type ScopedSettings,
  type SendHook,
  type SendHookInput,
  type SendVerdict,
  type WorkspaceCacheFile,
} from "../modules/config/index.ts";
import {
  REPOSITORY_WORKER_ROLES,
  isGuildRole,
  type GuildRole,
} from "../modules/primitives/index.ts";
import {
  GUILD_UPCASTERS,
  composeGuildSendPolicy,
  delegationTargetEvaluator,
  guildInstallation,
  GUILD_TURNS,
  majorityEvaluator,
  priorResolutionsEvaluator,
  priorResolutionsFixedEvaluator,
  scoreEvaluator,
  unresolvedExhaustedEvaluator,
} from "../modules/protocols/index.ts";
import {
  buildAckScenarios,
  buildAreaScenarios,
  buildConfigAdmissionScenarios,
  buildConfigScenarios,
  buildDelegationScenarios,
  buildGateAdvisoryProofScenarios,
  buildJudgmentConfigScenarios,
  buildJudgmentOverrideScenarios,
  buildJudgmentScenarios,
  buildMessagesScenarios,
  buildOutcomeCloseScenarios,
  buildOutcomeEscalationScenarios,
  buildOutcomeScenarios,
  buildOutcomeProdLinesProofScenarios,
  buildOutcomeProdSizeProofScenarios,
  buildOutcomeProvingProofScenarios,
  buildOutcomeConsultProofScenarios,
  buildOutcomeConsultScenarios,
  buildOutcomeReproveProofScenarios,
  buildOutcomeReproveScenarios,
  buildOutcomeExhaustedReadingProofScenarios,
  completeReview,
  interruptedReadings,
  buildOutcomeMainCheckingProofScenarios,
  buildOutcomeReleasePublishedProofScenarios,
  buildOutcomeMergeRequestedProofScenarios,
  buildOutcomeStackedMergeProofScenarios,
  buildStandingStepsProofScenarios,
  buildUserZeroDebtProofScenarios,
  buildLeadOptionalDebtsProofScenarios,
  buildNoDialogsProofScenarios,
  buildOutcomeAlreadyMetProofScenarios,
  buildOutcomeRepoIdProofScenarios,
  buildOutcomeBuildSlotProofScenarios,
  buildOutcomeReseatProofScenarios,
  buildIdealExperienceScenarios,
  buildOutcomeWithdrawProofScenarios,
  buildOutcomeWithdrawAllStatesProofScenarios,
  buildOutcomeWithdrawScenarios,
  buildNoteHoldProofScenarios,
  buildNoteHoldDropScenarios,
  buildUpcastProofScenarios,
  buildAwaitsUpcastProofScenarios,
  buildUpcastMergeRequestedScenarios,
  buildOutcomeSplitScenarios,
  buildProbeScenarios,
  buildTracerScenarios,
  buildVitalSignsScenarios,
  buildWorldObserverScenarios,
  type NamedScenarioFile,
} from "../modules/scenarios/index.ts";
import {
  decisions,
  deliveryContract,
  objectives,
  deliveryBudget,
  deliveryHoldsSql,
  deliveryReviews,
  vitalSigns,
  retroWindow,
  gardenContext,
  improvements as improvementsView,
  improvementHistory,
  investigationCost,
  closedInvestigationCosts,
  improvementsDue,
  investigationProgress,
  retroParticipations,
} from "../modules/queries/index.ts";
import {
  DEFAULT_GUILD_SEATING,
  GUILD_ACP_RUNTIME_ID,
  GUILD_RUNNERS,
  admitRunnerSurfaces,
  findIncompatibleCargoEnvKeys,
  guildAcpRuntime,
  guildBbSurface,
  githubCloseOutcomePrs,
  guildWorld,
  outcomeWithdrawTargets,
  pendingFindings,
  type GuildGrantOptions,
  type GuildRunners,
  type GuildSeating,
} from "../modules/world/index.ts";
import { restrictBetaToLead } from "../scenarios/config/lead-only-send-hook.ts";

import { GUILD_REGISTERED_OBSERVERS } from "./observers.ts";
import { MachineSchema, expandMachine, routeProfiles, admitProfileRoutes } from "./profiles.ts";

export interface GuildHostConfigInput extends ImprovementSettings {
  readonly machine?: typeof MachineSchema.Type;
  readonly name: string;
  readonly federation?: boolean;
  readonly slots?: GuildSlotsConfig;
  readonly seating?: GuildSeating;
  readonly surfaces?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly initialCases?: readonly GuildOpening[];
  readonly grants?: GuildGrantOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
  readonly defaults?: ScopedSettings;
  readonly accounts?: readonly AccountConfig[];
  readonly routing?: readonly RoutingRule[];
  readonly areas?: readonly AreaConfig[];
  readonly projects?: readonly ProjectDraft[];
}

/** telar's `open` input for one opening; `telar host` opens each once, keyed by its content. */
export interface OpeningInput {
  readonly kind: "open";
  readonly protocol: "area" | "conversation" | "outcome";
  readonly scope?: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/**
 * What `guild.config` returns: the team's openings move to `openings` and `initialCases` holds
 * telar's inputs for them. A configuration that failed team admission carries no spec;
 * `install:admit` names the problem.
 */
export type GuildHostConfig = Omit<GuildHostConfigInput, "initialCases"> & {
  /** What the team wrote, for `install:admit` to decode strictly. Nothing else reads it. */
  readonly turnHoldsSql?: string;
  readonly input?: unknown;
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
  ...improvementFields,
  name: Schema.String,
  federation: opt(Schema.Boolean),
  slots: opt(GuildSlotsConfigSchema),
  machine: opt(MachineSchema),
  seating: opt(telarType<GuildSeating>("Seating")),
  surfaces: opt(Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown))),
  initialCases: opt(Schema.Array(GuildOpeningSchema)),
  grants: opt(
    Schema.Struct({
      githubApi: opt(telarType<NetworkGrantDecl>("NetworkGrantDecl")),
      extraProcess: opt(Schema.Array(telarType<ProcessGrantDecl>("ProcessGrantDecl"))),
    }),
  ),
  checks: opt(Schema.Struct({ command: opt(Schema.Array(Schema.String)) })),
  pollIntervalMs: opt(Schema.Int),
  defaults: opt(ScopedSettingsSchema),
  accounts: opt(Schema.Array(AccountConfigSchema)),
  routing: opt(Schema.Array(RoutingRuleSchema)),
  areas: opt(Schema.Array(AreaConfigSchema)),
  projects: opt(Schema.Array(ProjectDraftSchema)),
});

const decodeHostConfigInput = Schema.decodeUnknownResult(GuildHostConfigInputSchema);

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
  const areas = effectiveAreas(config.name, config.areas, config.projects);
  const firstArea = isArray(areas) ? areas[0]?.id : undefined;
  const outcomes =
    projects.length === 0
      ? [outcomeScenario("guild/pack-outcome-order", DEFAULT_PACK_PROJECT)]
      : projects.map((p) => outcomeScenario(`guild/pack-outcome-${p.id}`, p.id));
  return [conversationScenario(firstArea ?? DEFAULT_PACK_AREA), ...outcomes];
}

const guildObjectives = objectives(GUILD_TURNS);
export const SCENARIO_PACKS: readonly (() => readonly NamedScenarioFile[])[] = [
  buildTracerScenarios,
  buildMessagesScenarios,
  buildJudgmentScenarios,
  buildJudgmentOverrideScenarios,
  buildJudgmentConfigScenarios,
  buildOutcomeScenarios,
  buildOutcomeCloseScenarios,
  buildOutcomeEscalationScenarios,
  buildOutcomeSplitScenarios,
  buildOutcomeProdLinesProofScenarios,
  buildOutcomeProdSizeProofScenarios,
  buildOutcomeProvingProofScenarios,
  buildOutcomeConsultProofScenarios,
  buildOutcomeConsultScenarios,
  buildOutcomeReproveProofScenarios,
  buildOutcomeReproveScenarios,
  buildOutcomeExhaustedReadingProofScenarios,
  completeReview,
  interruptedReadings,
  buildOutcomeMainCheckingProofScenarios,
  buildOutcomeReleasePublishedProofScenarios,
  buildOutcomeMergeRequestedProofScenarios,
  buildOutcomeStackedMergeProofScenarios,
  buildStandingStepsProofScenarios,
  buildUserZeroDebtProofScenarios,
  buildLeadOptionalDebtsProofScenarios,
  buildNoDialogsProofScenarios,
  buildOutcomeAlreadyMetProofScenarios,
  buildOutcomeRepoIdProofScenarios,
  buildOutcomeBuildSlotProofScenarios,
  buildOutcomeReseatProofScenarios,
  buildIdealExperienceScenarios,
  buildOutcomeWithdrawProofScenarios,
  buildOutcomeWithdrawAllStatesProofScenarios,
  buildOutcomeWithdrawScenarios,
  buildNoteHoldProofScenarios,
  buildNoteHoldDropScenarios,
  buildUpcastProofScenarios,
  buildAwaitsUpcastProofScenarios,
  buildUpcastMergeRequestedScenarios,
  buildAckScenarios,
  () => buildAreaScenarios(guildObjectives),
  buildConfigScenarios,
  buildConfigAdmissionScenarios,
  buildDelegationScenarios,
  buildGateAdvisoryProofScenarios,
  buildProbeScenarios,
  buildVitalSignsScenarios,
  buildWorldObserverScenarios,
];

export function* guildTests(): Iterable<InstallationTest> {
  for (const build of SCENARIO_PACKS) {
    for (const { scenario, queryProofs, failsWith } of build()) {
      if (failsWith !== undefined) {
        yield { scenario, failsWith };
      } else {
        yield queryProofs === undefined ? { scenario } : { scenario, proofs: queryProofs };
      }
    }
  }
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
                          role:
                            origin.role === "investigation-notifier"
                              ? origin.role
                              : guildRole(origin.role, "args.subject.origin.role"),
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
const decodeAreaId = Schema.decodeUnknownOption(AreaId);
const isArray = (value: unknown): boolean => Array.isArray(value);

function effectiveAreas(
  name: unknown,
  areas: GuildHostConfig["areas"],
  projects: GuildHostConfig["projects"],
): readonly AreaConfig[] {
  if (areas !== undefined) {
    const hasAreas = !isArray(areas) || areas.length > 0;
    const hasProjects = isArray(projects) && (projects?.length ?? 0) > 0;
    if (hasAreas || !hasProjects) return areas;
  }
  const fallback = Option.getOrUndefined(decodeAreaId(name));
  return fallback !== undefined ? [{ id: fallback }] : [];
}

const areaInput = ({ id }: AreaConfig): OpeningInput => ({
  kind: "open",
  protocol: "area",
  data: { area: id },
});

// telar hands an evaluated configuration back to `config` when it has no spec. There the team's
// openings already sit in `openings` and `initialCases` holds telar's inputs.
function telarOpenings(areas: readonly AreaConfig[], openings: unknown): OpeningInput[] {
  const areaEntries: readonly OpeningInput[] = isArray(areas) ? areas.map(areaInput) : [];
  return [
    ...areaEntries,
    ...(Option.getOrUndefined(decodeOpenings(openings))?.map(openingInput) ?? []),
  ];
}

function preserveHiddenInvalidProviderOptions(
  accounts: readonly AccountConfig[] | undefined,
): readonly AccountConfig[] | undefined {
  if (accounts === undefined || !isArray(accounts)) return accounts;
  let changed = false;
  const next: AccountConfig[] = accounts.map((account: AccountConfig): AccountConfig => {
    if (!Predicate.isObject(account) || !Object.hasOwn(account, "providerOptions")) return account;
    const rawOpts: unknown = Reflect.get(account, "providerOptions");
    if (!Predicate.isObject(rawOpts) || Array.isArray(rawOpts)) return account;
    const badKey = findInvalidProviderOptionKey(rawOpts);
    if (badKey === undefined || Object.prototype.propertyIsEnumerable.call(rawOpts, badKey)) {
      return account;
    }
    changed = true;
    const preserved: Record<string, string> = {};
    for (const key of Object.keys(rawOpts)) {
      const value: unknown = Reflect.get(rawOpts, key);
      if (typeof value === "string") {
        Object.defineProperty(preserved, key, {
          value,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    }
    const badVal: unknown = Reflect.get(rawOpts, badKey);
    Object.defineProperty(preserved, badKey, {
      value: typeof badVal === "string" ? badVal : "",
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return { ...account, providerOptions: preserved };
  });
  return changed ? next : accounts;
}

function improvementOptions({
  retro,
  garden,
  improvements,
}: ImprovementSettings): ImprovementSettings {
  return {
    ...(retro !== undefined ? { retro } : {}),
    ...(garden !== undefined ? { garden } : {}),
    ...(improvements !== undefined ? { improvements } : {}),
  };
}

function turnHolds(projects: GuildHostConfigInput["projects"]): string | undefined {
  return Array.isArray(projects) &&
    projects?.some((p: ProjectDraft) => p?.delivery?.mode === "enforce")
    ? deliveryHoldsSql
    : undefined;
}

function buildHostConfig(input: GuildHostConfigInput | GuildHostConfig): GuildHostConfig {
  const { seating } = expandMachine(input.machine, input.seating, canonicalJson);
  const openings: unknown = input.initialCases;
  const accounts = preserveHiddenInvalidProviderOptions(input.accounts);
  const normalizedInput =
    accounts !== input.accounts && accounts !== undefined ? { ...input, accounts } : input;
  const inputs = telarOpenings(effectiveAreas(input.name, input.areas, input.projects), openings);
  return {
    name: input.name,
    input: normalizedInput,
    ...(turnHolds(input.projects) !== undefined ? { turnHoldsSql: deliveryHoldsSql } : {}),
    ...(openings !== undefined ? { openings } : {}),
    ...(inputs.length > 0 ? { initialCases: inputs } : {}),
    ...(input.federation !== undefined ? { federation: input.federation } : {}),
    ...improvementOptions(input),
    ...(input.slots !== undefined ? { slots: input.slots } : {}),
    ...(input.machine !== undefined ? { machine: input.machine } : {}),
    ...(seating !== undefined ? { seating } : {}),
    ...(input.surfaces !== undefined ? { surfaces: input.surfaces } : {}),
    ...(input.grants !== undefined ? { grants: input.grants } : {}),
    ...(input.checks !== undefined ? { checks: input.checks } : {}),
    ...(input.pollIntervalMs !== undefined ? { pollIntervalMs: input.pollIntervalMs } : {}),
    ...(input.defaults !== undefined ? { defaults: input.defaults } : {}),
    ...(accounts !== undefined ? { accounts } : {}),
    ...(input.routing !== undefined ? { routing: input.routing } : {}),
    ...(input.areas !== undefined ? { areas: input.areas } : {}),
    ...(input.projects !== undefined ? { projects: input.projects } : {}),
  };
}

/** Keys guild copies unchanged from the team's input. telar replaces `seating` with its merge. */
const COPIED_KEYS = [
  "machine",
  "name",
  "federation",
  "slots",
  "surfaces",
  "retro",
  "garden",
  "improvements",
  "grants",
  "checks",
  "pollIntervalMs",
  "defaults",
  "accounts",
  "routing",
  "areas",
  "projects",
] as const;
const NORMALIZED_KEYS: ReadonlySet<string> = new Set([
  ...COPIED_KEYS,
  "turnHoldsSql",
  "input",
  "openings",
  "initialCases",
  "seating",
  "spec",
]);

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (Predicate.isObject(value)) {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, v]) => `${JSON.stringify(key)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Whether `config` is guild's own output for its `input`, as telar hands it back: no key guild
 * does not write, every copied key equal to the input's, and openings derived from them. A team's
 * own `input` key fails this, so the team's config is then decoded as written.
 */
function isNormalizedConfig(
  config: GuildHostConfigInput | GuildHostConfig,
): config is GuildHostConfig & { readonly input: Readonly<Record<string, unknown>> } {
  if (!("input" in config) || !Predicate.isObject(config.input)) return false;
  const input = config.input;
  const configRecord: Readonly<Record<string, unknown>> = config;
  return (
    configRecord["turnHoldsSql"] === turnHolds(config.projects) &&
    Object.keys(config).every((key) => NORMALIZED_KEYS.has(key)) &&
    COPIED_KEYS.every((key) => canonicalJson(configRecord[key]) === canonicalJson(input[key])) &&
    canonicalJson(configRecord["openings"]) === canonicalJson(input["initialCases"]) &&
    canonicalJson(configRecord["initialCases"] ?? []) ===
      canonicalJson(
        telarOpenings(
          effectiveAreas(config.name, config.areas, config.projects),
          configRecord["openings"],
        ),
      )
  );
}

function normalizeHostConfig(options: GuildHostConfigInput | GuildHostConfig): GuildHostConfig {
  return isNormalizedConfig(options) ? options : buildHostConfig(options);
}

function admitTeam(
  config: GuildHostConfig,
): Result.Result<AdmittedGuildConfig, readonly ConfigValidationError[]> {
  return admitGuildConfig({
    format: "telar-guild.config/1",
    ...(config.federation !== undefined ? { federation: config.federation } : {}),
    ...improvementOptions(config),
    ...(config.slots !== undefined ? { slots: config.slots } : {}),
    seating: {},
    ...(config.defaults !== undefined ? { defaults: config.defaults } : {}),
    accounts: config.accounts ?? [],
    ...(config.routing !== undefined ? { routing: config.routing } : {}),
    areas: effectiveAreas(config.name, config.areas, config.projects),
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

function validHostGrants(grants: GuildGrantOptions | undefined): GuildGrantOptions | undefined {
  return grants !== undefined &&
    typeof grants === "object" &&
    grants !== null &&
    !Array.isArray(grants)
    ? grants
    : undefined;
}

function teamSpec(config: GuildHostConfig): TelarSpecV1 {
  const team = admitTeam(config);
  if (Result.isFailure(team)) {
    throw new PluginCallError("INVALID_CONFIG", "the team configuration failed admission");
  }
  const grants = validHostGrants(config.grants);
  const seating = mergeSeating(DEFAULT_GUILD_SEATING, config.seating);
  const world = guildWorld(team.success, {
    ...(grants !== undefined ? { grants } : {}),
    ...(seating !== undefined ? { seating } : {}),
  });
  return guildInstallation(team.success, {
    world,
    installationName: config.name,
    ...(config.machine?.stall ? { stall: config.machine.stall } : {}),
  });
}

function profileEnvRecord(cfg: unknown): Readonly<Record<string, unknown>> | undefined {
  if (!Predicate.isObject(cfg) || Array.isArray(cfg)) return undefined;
  const env: unknown = Reflect.get(cfg, "env");
  return Predicate.isObject(env) && !Array.isArray(env) ? env : undefined;
}

function admitCargoProofCacheSeating(
  projects: readonly ProjectDraft[] | undefined,
  seating: GuildSeating,
  machineRoles: Readonly<Record<string, readonly [string, ...string[]]>> | undefined,
): readonly AdmissionProblem[] {
  const optedIn = (projects ?? [])
    .filter((project) => project.cargoProofCache === true)
    .map((project) => project.id);
  if (optedIn.length === 0) return [];
  const optedInList = optedIn.join(", ");
  const problems: AdmissionProblem[] = [];
  const roles =
    Predicate.isObject(seating.roles) && !Array.isArray(seating.roles) ? seating.roles : undefined;

  for (const role of REPOSITORY_WORKER_ROLES) {
    const rawEntry: unknown = roles?.[role];
    const entry =
      Predicate.isObject(rawEntry) && !Array.isArray(rawEntry) ? roles?.[role] : undefined;
    if (entry?.manual === true) continue;
    const profiles = Array.isArray(entry?.profiles)
      ? entry.profiles
      : Predicate.isObject(entry?.profile) && !Array.isArray(entry.profile)
        ? [entry.profile]
        : undefined;
    if (profiles !== undefined) {
      const namedMachineProfiles = machineRoles?.[role];
      profiles.forEach((profile, index) => {
        if (!Predicate.isObject(profile) || Array.isArray(profile)) return;
        const machineProfileName = namedMachineProfiles?.[index];
        const profilePath =
          machineProfileName !== undefined
            ? `machine.profiles.${machineProfileName}`
            : Array.isArray(entry?.profiles)
              ? `seating.roles.${role}.profiles[${String(index)}]`
              : `seating.roles.${role}.profile`;
        if (typeof profile.runtime === "string" && profile.runtime !== GUILD_ACP_RUNTIME_ID) {
          const acct = typeof profile.account === "string" ? profile.account : String(index);
          problems.push({
            path: `${profilePath}.runtime`,
            message: `CARGO_PROOF_CACHE_REQUIRES_GUILD_ACP: automated proof role "${role}" profile "${acct}" uses runtime "${profile.runtime}" instead of "${GUILD_ACP_RUNTIME_ID}" for cargoProofCache project(s) ${optedInList}`,
            fix: `Switch ${profilePath}.runtime to "${GUILD_ACP_RUNTIME_ID}", remove this fallback profile, set seating.roles["${role}"].manual = true, or set cargoProofCache: false.`,
          });
        }
        for (const key of findIncompatibleCargoEnvKeys(profileEnvRecord(profile.cfg))) {
          const acct = typeof profile.account === "string" ? profile.account : String(index);
          problems.push({
            path: `${profilePath}.cfg.env.${key}`,
            message: `CARGO_PROOF_CACHE_ENV_CONFLICT: role "${role}" profile "${acct}" sets static ${key} in cfg.env, which conflicts with cargoProofCache on project(s) ${optedInList}`,
            fix: `Remove ${key} from ${profilePath}.cfg.env so ${GUILD_ACP_RUNTIME_ID} assigns per-seat Cargo target and build directories, or set cargoProofCache: false.`,
          });
        }
      });
      continue;
    }
    const runner =
      typeof entry?.runner === "string"
        ? entry.runner
        : typeof seating.runner === "string"
          ? seating.runner
          : undefined;
    if (runner !== undefined) {
      problems.push({
        path: typeof entry?.runner === "string" ? `seating.roles.${role}.runner` : "seating.runner",
        message: `CARGO_PROOF_CACHE_REQUIRES_GUILD_ACP: automated proof role "${role}" uses runner "${runner}" instead of "${GUILD_ACP_RUNTIME_ID}" for cargoProofCache project(s) ${optedInList}`,
        fix: `Seat seating.roles["${role}"] on "${GUILD_ACP_RUNTIME_ID}" profiles (or declare "${role}" in machine.roles), set seating.roles["${role}"].manual = true, or set cargoProofCache: false.`,
      });
    }
  }
  return problems;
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
  const decoded = decodeHostConfigInput(
    isNormalizedConfig(config) ? config.input : config,
    STRICT_DECODE,
  );
  const errors = [
    ...(Result.isFailure(decoded) ? schemaIssueErrors(decoded.failure.issue) : []),
    ...Result.match(admitTeam(config), { onSuccess: () => [], onFailure: (failure) => failure }),
  ];
  const seen = new Set<string>();
  const addProblem = (problem: AdmissionProblem): void => {
    const key = `${problem.path}\u0000${problem.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push(problem);
  };
  for (const error of errors) {
    addProblem({ path: problemPath(error.path), message: error.reason, fix: error.fix });
  }
  let expandedSeating = config.seating;
  if (Result.isSuccess(decoded)) {
    for (const problem of admitProfileRoutes(decoded.success.machine, decoded.success.routing))
      addProblem(problem);
    const expanded = expandMachine(decoded.success.machine, decoded.success.seating, canonicalJson);
    for (const problem of expanded.problems) addProblem(problem);
    if (expanded.seating !== undefined) expandedSeating = expanded.seating;
  }
  const effectiveSeating = mergeSeating(DEFAULT_GUILD_SEATING, expandedSeating);
  if (effectiveSeating !== undefined) {
    for (const problem of admitRunnerSurfaces(effectiveSeating)) {
      addProblem(problem);
    }
    if (Result.isSuccess(decoded)) {
      for (const problem of admitCargoProofCacheSeating(
        decoded.success.projects,
        effectiveSeating,
        decoded.success.machine?.roles,
      )) {
        addProblem(problem);
      }
    }
  }
  return problems;
}

type GuildDef = DefinedInstallation<"guild", GuildHostConfigInput, GuildHostConfig, GuildRunners>;

const guildInstallationDef: GuildDef = defineInstallation({
  name: "guild",
  capabilities: ["process", "network", "read", "files"],
  runners: GUILD_RUNNERS,
  runtimes: [guildAcpRuntime],
  surfaces: [guildBbSurface],
  observers: GUILD_REGISTERED_OBSERVERS,
  actions: [githubCloseOutcomePrs],
  config: normalizeHostConfig,
  spec: teamSpec,
  pack: packScenarios,
  test: guildTests,
  admit: admitHostConfig,
  seating: DEFAULT_GUILD_SEATING,
  views: [
    ...workViews,
    judgmentAccuracy,
    decisions,
    deliveryContract,
    guildObjectives,
    deliveryBudget,
    deliveryReviews,
    vitalSigns,
    retroWindow,
    gardenContext,
    improvementsView,
    improvementHistory,
    investigationCost,
    closedInvestigationCosts,
    improvementsDue,
    investigationProgress,
    retroParticipations,
    pendingFindings,
    outcomeWithdrawTargets,
  ],
  evaluators: [
    majorityEvaluator,
    scoreEvaluator,
    delegationTargetEvaluator,
    priorResolutionsEvaluator,
    priorResolutionsFixedEvaluator,
    unresolvedExhaustedEvaluator,
  ],
  upcasters: GUILD_UPCASTERS,
  fills: {
    "input:guild.config-check": (args) => {
      const checked = checkGuildConfig(args);
      if (Result.isFailure(checked)) {
        throw new PluginCallError(checked.failure.code, checked.failure.message);
      }
      scenarioConfig = checked.success.scenarioConfig ?? scenarioConfig;
      return { extensions: checked.success.extensions };
    },
    "hook:guild.profiles": routeProfiles,
    "hook:guild.send": (args) => {
      const input = toGuildSendInput(decodeSendHookArgs(args));
      return toWireVerdict(Effect.runSync(composeGuildSendPolicy(input, teamSendHook())));
    },
  },
});

type WorkTarget = `group:${string}/${string}#${bigint}` | `case:${string}`;
type WorkOrder = { readonly target: WorkTarget; readonly reason: string };
type Move = WorkOrder & { readonly expiresAtMs?: number } & (
    | { readonly position: "first"; readonly before?: never }
    | { readonly position: "before"; readonly before: WorkTarget }
  );
type Clear = WorkOrder & { readonly expiresAtMs?: never };
type Priority = { readonly _tag: "Prioritize" };
export const work: {
  readonly prioritize: (order: Move) => Priority & Move;
  readonly clearPriority: (order: Clear) => Priority & WorkOrder & { readonly position: "clear" };
} = {
  prioritize: ({ target, reason, position, before, expiresAtMs }) => ({
    _tag: "Prioritize",
    target,
    reason,
    ...(position === "before" ? { position, before } : { position }),
    ...(expiresAtMs === undefined ? {} : { expiresAtMs }),
  }),
  clearPriority: ({ target, reason }) => ({
    _tag: "Prioritize",
    target,
    reason,
    position: "clear",
  }),
};

export const declare: DeclareFrame<"guild"> = guildInstallationDef.declare;
export const call: (frame: unknown) => InstallationCallReply = guildInstallationDef.call;
export interface GuildInstallation {
  readonly name: "guild";
  readonly declare: DeclareFrame<"guild">;
  readonly config: (options: GuildHostConfigInput) => GuildHostConfig;
  readonly call: (frame: unknown) => InstallationCallReply;
}

export { type WorkspaceCacheFile };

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
