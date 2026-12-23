/*
 * guild installation fiche
 *
 * demands:
 *   Bounded loops (exchanges, design and build reopens, split parts, escalations, seen retries),
 *   blind and lineage role views, authorization classes with evidence-gated delegation on reserved
 *   classes, multi-rung judgment ladders with higher-rung overrides, message acknowledgements with
 *   miss handling, and a send hook.
 *
 * roles:
 *   user (the person guild works for, holds zero debts and alone authorizes reserved classes:
 *   money, credentials, people, irreversible), chief-of-staff (faces the User in conversations,
 *   opens outcomes, writes Briefs, decides non-reserved classes directly, records reserved
 *   decisions with user-message evidence, and pays ask-brief read acknowledgements), area (holds one area's
 *   context for its whole life and opens its topics), area-architect (answers for quality and
 *   order across one area), topic (holds one conversation with the User), lead (runs a project's
 *   outcomes from order through merge and close), builder (builds the change from the
 *   architect's design), verifier (opt-in: writes the proof blindly from the order and runs
 *   it), reviewer (tries to break the result and checks tests blindly, cheap and strong judgment
 *   rungs), architect (writes each outcome's design, persistent per project), retro and gardener
 *   (one investigator per run).
 *
 * work:
 *   Areas (root protocol, one per configured area) open topics, which are conversations.
 *   Conversations hold User and chief-of-staff exchanges, record decisions,
 *   gate User asks behind a clarity judgment, and open outcomes. Each outcome moves through
 *   the architect's design, the lead's go, build, one blind reviewer
 *   reading, merge, production seen, and no-regression close, or splits into child outcomes.
 *   A team or project that sets readers to "full" adds, on shape changes, a proving state where
 *   the verifier writes the proof on the outcome before the build, and the architect's and
 *   verifier's readings. Missed message acknowledgements
 *   open missed-ack cases. Two judgment ladders (clarity, seen)
 *   each ship with an override protocol.
 *
 * world:
 *   World checks: result.diff, result.prod-size, ci.green, github.merged, release.published, production.seen, and health.no-regression. Send hook: guild.send.
 *   Each team supplies areas, projects, repos, recipes, CI checks, production checks, health
 *   measures, seating, and account pools through an admitted configuration.
 *
 * trail:
 *   telar's append-only trail (SQLite in the installation home at runtime, or in-memory during
 *   scenarios). The installation declares read-only queries over it; telar query <name> runs them.
 *
 * human:
 *   The User talks to the chief of staff in conversation and never drives telar directly. The
 *   chief of staff receives clarity-checked ask-brief messages, pays their read acknowledgements,
 *   decides non-reserved classes directly, and records reserved-class answers with user-message
 *   evidence. Teams run telar init, telar check, and telar host. Seats run telar show, telar read,
 *   and telar answer.
 *
 * measures:
 *   Acknowledgement latency (time-to-read, time-to-ack) in modules/queries/ and judgment
 *   accuracy from telar/std. Per-repo health measures checked by health.no-regression. Account caps
 *   and spendCapUsd.
 */
import {
  compile,
  installation,
  role,
  type AnyMessageKind,
  type AnyProtocol,
  type AnyRole,
  type JsonObject,
  type SeatLabelsDecl,
  type TelarSpecV1,
} from "telar/spec";
import { missedAckProtocol, withRungLabels } from "telar/std";
import {
  improvementPolicies,
  isAdmittedGuildConfig,
  projectRoster,
  resolveSettings,
  type AdmittedGuildConfig,
  type RouteTarget,
} from "../../config/index.ts";
import {
  AreaOpenedMessageKind,
  AttemptStoppedMessageKind,
  AskBriefMessageKind,
  BriefReturnedMessageKind,
  ConversationAnsweredMessageKind,
  DelegationCompletedMessageKind,
  DelegationRejectedMessageKind,
  MISSED_ACK,
  WordMessageKind,
  InvestigationDueMessageKind,
} from "../../messages/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import {
  GITHUB_TOKEN_SECRET_REF,
  checkGithubObserverAuth,
  guildWorld,
  type GuildWorld,
} from "../../world/index.ts";
import { investigation, improvementProtocol, IMPROVEMENT_TURNS } from "./improvement.ts";
import { AREA_TURNS, buildAreaProtocol } from "./area.ts";
import type { GatePromotion } from "./checks.ts";
import { clarityJudgment, clarityOverride } from "./clarity.ts";
import { CONSULT_PROTOCOL_NAME, CONSULT_TURNS, consultProtocol } from "./consult.ts";
import {
  CONVERSATION_PROTOCOL_NAME,
  CONVERSATION_TURNS,
  ESCALATION_PROTOCOL_NAME,
  ESCALATION_TURNS,
  conversationProtocol,
  escalationProtocol,
} from "./conversation.ts";
import { DELEGATION_PROTOCOL_NAME, DELEGATION_TURNS, delegationProtocol } from "./delegation.ts";
import {
  GATE_PROMOTION_PROTOCOL_NAME,
  GATE_PROMOTION_TURNS,
  gatePromotionProtocol,
} from "./gate-promotion.ts";
import { HOLD_PROTOCOL_NAME, HOLD_TURNS, holdProtocol } from "./hold.ts";
import { projectOutcomeConfig } from "./outcome-contracts.ts";
import { OUTCOME_TURNS, outcomeProtocol } from "./outcome-protocol.ts";
import { readingProtocol } from "./reading.ts";
import {
  AREA_PROTOCOL_NAME,
  GUILD_ROLE_BINDINGS,
  chiefOfStaff,
  guildClasses,
  guildRoles,
  withDelegationBrief,
  withInvestigationBrief,
} from "./roles.ts";
import { outcomeJudgments } from "./sizing.ts";
import { checkNoUserDebts, checkTurns, type DeclaredTurns } from "./turns.ts";

export {
  caseHead,
  GUILD_PROTOCOL_HEAD_FIELDS,
  MissingCaseHeadError,
  type CaseHeadField,
} from "./case-head.ts";
export { projectOutcomeConfig } from "./outcome-contracts.ts";

const defaultMessages: readonly AnyMessageKind[] = [
  AreaOpenedMessageKind,
  AttemptStoppedMessageKind,
  AskBriefMessageKind,
  BriefReturnedMessageKind,
  ConversationAnsweredMessageKind,
  WordMessageKind,
];
const rungLabels: Readonly<Partial<Record<string, readonly [string, ...string[]]>>> = {
  "chief-of-staff": ["chief"],
  reviewer: ["cheap", "strong"],
};

/** The declared turn of every open state of every guild-authored protocol (ADR 0103). */
export const GUILD_TURNS: DeclaredTurns = {
  [AREA_PROTOCOL_NAME]: AREA_TURNS,
  [CONVERSATION_PROTOCOL_NAME]: CONVERSATION_TURNS,
  [ESCALATION_PROTOCOL_NAME]: ESCALATION_TURNS,
  [DELEGATION_PROTOCOL_NAME]: DELEGATION_TURNS,
  [GATE_PROMOTION_PROTOCOL_NAME]: GATE_PROMOTION_TURNS,
  [HOLD_PROTOCOL_NAME]: HOLD_TURNS,
  outcome: OUTCOME_TURNS,
  [CONSULT_PROTOCOL_NAME]: CONSULT_TURNS,
};

export interface GuildInstallationOptions {
  readonly stall?: { readonly warnAfterMs: number; readonly reviewAfterMs: number };
  readonly extraProtocols?: readonly AnyProtocol[];
  readonly extraMessages?: readonly AnyMessageKind[];
  readonly seatLabels?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
  readonly world?: GuildWorld;
  readonly installationName?: string;
  readonly promotedChecks?: Readonly<Record<string, GatePromotion>>;
}

function projectRouteTarget(target: RouteTarget): JsonObject {
  return {
    account: target.account,
    ...(target.model !== undefined ? { model: target.model } : {}),
    ...(target.effort !== undefined ? { effort: target.effort } : {}),
  };
}

function guildRules(config: AdmittedGuildConfig): JsonObject {
  const projects: Record<string, JsonObject> = {};
  for (const project of config.projects) {
    projects[project.data.id] = {
      area: project.data.area,
      ...(project.data.cargoProofCache === true ? { cargoProofCache: true } : {}),
      repos: project.data.repos.map((repo) => ({
        id: repo.id,
        remote: repo.remote,
        defaultBranch: repo.defaultBranch,
        ...(repo.docsPath !== undefined ? { docsPath: repo.docsPath } : {}),
        ...(repo.workspaceCacheFiles !== undefined && repo.workspaceCacheFiles.length > 0
          ? {
              workspaceCacheFiles: repo.workspaceCacheFiles.map((file) => ({
                path: file.path,
                content: file.content,
              })),
            }
          : {}),
      })),
    };
  }
  const accounts: readonly JsonObject[] = config.data.accounts.map((account) => ({
    id: account.id,
    provider: account.provider,
    cap: account.cap,
    enabled: account.enabled ?? true,
    ...(account.defaultModel !== undefined ? { defaultModel: account.defaultModel } : {}),
    ...(account.defaultEffort !== undefined ? { defaultEffort: account.defaultEffort } : {}),
    ...(account.providerOptions !== undefined
      ? { providerOptions: { ...account.providerOptions } }
      : {}),
    ...(account.allowedAreas !== undefined ? { allowedAreas: [...account.allowedAreas] } : {}),
    ...(account.cacheTtlMs !== undefined ? { cacheTtlMs: account.cacheTtlMs } : {}),
  }));
  const routing: readonly JsonObject[] = (config.data.routing ?? []).map((rule) => ({
    match: {
      ...(rule.match.area !== undefined ? { area: rule.match.area } : {}),
      ...(rule.match.project !== undefined ? { project: rule.match.project } : {}),
      ...(rule.match.topicKind !== undefined ? { topicKind: rule.match.topicKind } : {}),
      ...(rule.match.role !== undefined ? { role: rule.match.role } : {}),
      ...(rule.match.maxEstimatedLines !== undefined
        ? { maxEstimatedLines: rule.match.maxEstimatedLines }
        : {}),
    },
    prefer: projectRouteTarget(rule.prefer),
    ...(rule.fallback !== undefined ? { fallback: rule.fallback.map(projectRouteTarget) } : {}),
  }));
  return {
    areas: config.data.areas.map((a) => a.id),
    projects,
    accounts,
    routing,
  };
}

const DEFAULT_SPEC_CACHE_LIMIT = 8;
const defaultSpecByConfigRef = new WeakMap<AdmittedGuildConfig, TelarSpecV1>();
const defaultSpecByConfigJson = new Map<string, TelarSpecV1>();

export function guildInstallation(
  config: AdmittedGuildConfig,
  options?: GuildInstallationOptions,
): TelarSpecV1 {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("guildInstallation requires an AdmittedGuildConfig from admitGuildConfig");
  }
  if (options === undefined) {
    const byRef = defaultSpecByConfigRef.get(config);
    if (byRef !== undefined) return byRef;
    const key = JSON.stringify(config.raw);
    const byJson = defaultSpecByConfigJson.get(key);
    if (byJson !== undefined) {
      defaultSpecByConfigJson.delete(key);
      defaultSpecByConfigJson.set(key, byJson);
      defaultSpecByConfigRef.set(config, byJson);
      return byJson;
    }
    const built = buildGuildInstallation(config);
    if (defaultSpecByConfigJson.size >= DEFAULT_SPEC_CACHE_LIMIT) {
      const oldest = defaultSpecByConfigJson.keys().next().value;
      if (oldest !== undefined) defaultSpecByConfigJson.delete(oldest);
    }
    defaultSpecByConfigJson.set(key, built);
    defaultSpecByConfigRef.set(config, built);
    return built;
  }
  return buildGuildInstallation(config, options);
}

function areaProtocols(config: AdmittedGuildConfig) {
  const policies = improvementPolicies(config).map((policy) => ({
    ...policy,
    repos:
      config.projects.find((p) => p.data.id === policy.project)?.data.repos.map((r) => r.id) ?? [],
  }));
  const investigations = (["retro", "garden"] as const)
    .filter((k) => policies.some((p) => p[k]))
    .map((k) => investigation(k, policies));
  const improvementProtocols = investigations.length
    ? [...investigations.map((i) => i.proto), improvementProtocol()]
    : [];
  const turns = {
    ...GUILD_TURNS,
    ...Object.fromEntries(investigations.map((i) => [i.proto.name, i.turns])),
    improvement: IMPROVEMENT_TURNS,
  };
  const areaProto = buildAreaProtocol({ multiArea: config.data.areas.length > 1, policies });
  return { areaProto, turns, improvementProtocols };
}
function assertTurns(turnViolations: readonly string[]) {
  if (turnViolations.length > 0) {
    throw new Error(
      `guild protocol states answered outside their turn (ADR 0103); make each step optional or fix the turn:\n${turnViolations.join("\n")}`,
    );
  }
}
function installationRoles(
  config: AdmittedGuildConfig,
  improvementProtocols: readonly AnyProtocol[],
  options?: GuildInstallationOptions,
) {
  const extraSeatLabels: Readonly<Record<string, SeatLabelsDecl | undefined>> =
    options?.seatLabels ?? {};
  const participations = improvementPolicies(config).some(
    (p) => p.retro?.participation === "all" || p.retro?.participation === "friction",
  );
  const roles: readonly AnyRole[] = guildRoles.map((original) => {
    const base = withInvestigationBrief(
      original,
      improvementProtocols,
      participations,
      options?.world?.automatedInvestigators,
    );
    const withBrief =
      config.data.federation && (base.name === "user" || base.name === "chief-of-staff")
        ? { ...base, brief: withDelegationBrief(base.brief) }
        : base;
    const rungs = rungLabels[withBrief.name];
    const withRungs =
      rungs === undefined ? withBrief : { ...withBrief, ...withRungLabels(withBrief, rungs) };
    const extra = extraSeatLabels[withBrief.name];
    if (extra === undefined) return withRungs;
    const merged: Record<string, readonly [string, ...string[]]> = { ...withRungs.seatLabels };
    for (const [key, values] of Object.entries(extra)) {
      const existing = merged[key] ?? [];
      const combined = [...new Set([...existing, ...values])].toSorted();
      const [first, ...rest] = combined;
      if (first !== undefined) merged[key] = [first, ...rest];
    }
    return { ...withRungs, seatLabels: merged };
  });
  return roles;
}
function installationMessages(
  config: AdmittedGuildConfig,
  world: GuildWorld,
  roles: readonly AnyRole[],
  options?: GuildInstallationOptions,
) {
  const findRole = (name: string): AnyRole => {
    const found = roles.find((r) => r.name === name);
    if (found === undefined) throw new Error(`Unknown guild role ${name}`);
    return found;
  };

  const extraResponsible = (options?.extraMessages ?? []).flatMap((m) =>
    m.ack.kind === "none"
      ? []
      : m.ack.onMiss.flatMap((a) =>
          a.kind === "open-on-miss" &&
          a.protocol.name === MISSED_ACK.name &&
          a.forRole.name !== chiefOfStaff.name
            ? [findRole(a.forRole.name)]
            : [],
        ),
  );
  const missedAck = missedAckProtocol({
    responsible: [findRole(chiefOfStaff.name), ...new Set(extraResponsible)],
  });

  const mergedMessages = new Map<string, AnyMessageKind>(defaultMessages.map((m) => [m.name, m]));
  if (world.investigationNotifier)
    mergedMessages.set(InvestigationDueMessageKind.name, InvestigationDueMessageKind);
  if (config.data.federation) {
    mergedMessages.set(DelegationCompletedMessageKind.name, DelegationCompletedMessageKind);
    mergedMessages.set(DelegationRejectedMessageKind.name, DelegationRejectedMessageKind);
  }
  for (const m of options?.extraMessages ?? []) mergedMessages.set(m.name, m);

  return { missedAck, messages: [...mergedMessages.values()] };
}

function exchangeLimits(config: AdmittedGuildConfig) {
  const defaultMaxExchanges = config.data.defaults.maxExchangesPerConversation;
  const areaMaxExchanges = Object.fromEntries(
    config.data.areas.map((a) => [
      a.id,
      resolveSettings(config, { areaId: a.id }).maxExchangesPerConversation.value,
    ]),
  );
  const projectMaxExchanges = Object.fromEntries(
    config.projects.map((p) => [
      p.data.id,
      resolveSettings(config, { areaId: p.data.area, projectId: p.data.id })
        .maxExchangesPerConversation.value,
    ]),
  );
  return { defaultMaxExchanges, areaMaxExchanges, projectMaxExchanges };
}

function buildGuildInstallation(
  config: AdmittedGuildConfig,
  options?: GuildInstallationOptions,
): TelarSpecV1 {
  const world = options?.world ?? guildWorld(config);
  const githubGrant = world.grants["guild"]?.network?.[0];
  const projection = projectOutcomeConfig(config, world.observers, {
    ...(githubGrant?.scheme !== undefined ? { scheme: githubGrant.scheme } : {}),
    ...(githubGrant?.authority !== undefined ? { authority: githubGrant.authority } : {}),
    ...(options?.installationName !== undefined
      ? { installationName: options.installationName }
      : {}),
  });
  const { defaultMaxExchanges, areaMaxExchanges, projectMaxExchanges } = exchangeLimits(config);
  const { areaProto, turns, improvementProtocols } = areaProtocols(config);
  const roles = installationRoles(config, improvementProtocols, options);
  const dialogOptions = {
    defaultMaxExchanges,
    areaMaxExchanges,
    projectIds: Object.keys(projection.areaByProject),
    federation: config.data.federation,
    investigations: improvementProtocols.length > 0,
  };
  const conversation = conversationProtocol(dialogOptions);
  const escalation = escalationProtocol(dialogOptions);
  const delegation = config.data.federation
    ? [
        delegationProtocol(
          world.observers.instanceCaseObserve !== undefined || options?.promotedChecks !== undefined
            ? {
                ...(world.observers.instanceCaseObserve !== undefined
                  ? { instanceCaseObserve: world.observers.instanceCaseObserve }
                  : {}),
                ...(options?.promotedChecks !== undefined
                  ? { promotedChecks: options.promotedChecks }
                  : {}),
              }
            : undefined,
        ),
      ]
    : [];
  const outcome = outcomeProtocol({
    allowSuspension: options?.stall !== undefined,
    defaultMaxExchanges,
    projectMaxExchanges,
    projection,
    ...(options?.promotedChecks !== undefined ? { promotedChecks: options.promotedChecks } : {}),
  });
  const { missedAck, messages } = installationMessages(config, world, roles, options);
  const hold = holdProtocol(dialogOptions.projectIds);
  const gatePromotion = gatePromotionProtocol();
  const turnViolations = checkTurns(
    [
      areaProto,
      ...improvementProtocols,
      conversation,
      escalation,
      ...delegation,
      gatePromotion,
      hold,
      outcome,
      consultProtocol,
    ],
    turns,
  );
  assertTurns(turnViolations);

  const compiled = compile(
    installation({
      name: "guild",
      roles: world.investigationNotifier
        ? [...roles, role("investigation-notifier", { view: "blind" })]
        : roles,
      classes: guildClasses,
      root: areaProto,
      protocols: [
        areaProto,
        ...improvementProtocols,
        conversation,
        escalation,
        ...delegation,
        gatePromotion,
        hold,
        clarityJudgment.protocol,
        clarityOverride,
        outcome,
        ...outcomeJudgments.protocols,
        readingProtocol,
        consultProtocol,
        missedAck,
        ...(options?.extraProtocols ?? []),
      ],
      messages,
      roster: {
        ...projectRoster(config),
        bindings: world.investigationNotifier
          ? { ...GUILD_ROLE_BINDINGS, "investigation-notifier": { by: "case" } }
          : GUILD_ROLE_BINDINGS,
        grants: world.grants,
      },
      hooks: { send: "guild.send" },
      rules: {
        ...guildRules(config),
        ...(options?.stall
          ? {
              turnReview: {
                protocol: "outcome",
                state: "building",
                role: "builder",
                suspendTag: "Suspend",
                warnAfterMs: options.stall.warnAfterMs,
                reviewAfterMs: options.stall.reviewAfterMs,
              },
            }
          : {}),
      },
    }),
  );
  const userDebtViolations = checkNoUserDebts(compiled, turns);
  if (userDebtViolations.length > 0) {
    throw new Error(
      `guild user seat must hold zero debts (ADR 0117):\n${userDebtViolations.join("\n")}`,
    );
  }
  const githubAuthViolations = checkGithubObserverAuth(compiled);
  if (githubAuthViolations.length > 0) {
    throw new Error(
      `guild GitHub observers require "${GITHUB_TOKEN_SECRET_REF}" in roster.grants.guild.network[].secrets:\n${githubAuthViolations.join("\n")}`,
    );
  }
  return compiled;
}
