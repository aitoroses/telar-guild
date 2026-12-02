/*
 * guild installation fiche
 *
 * demands:
 *   Bounded loops (exchanges, design and build reopens, split parts, escalations, seen retries),
 *   blind and lineage role views, authorization classes with away delegation and reserved classes,
 *   multi-rung judgment ladders with higher-rung overrides, message acknowledgements with miss
 *   handling, and a send hook.
 *
 * roles:
 *   user (the person guild works for, alone authorizes reserved classes: money, credentials,
 *   people, irreversible), chief-of-staff (faces the User in conversations, opens outcomes,
 *   writes Briefs, decides non-reserved classes when the User is away), area (holds one area's
 *   context for its whole life and opens its topics), area-architect (answers for quality and
 *   order across one area), topic (holds one conversation with the User), lead (runs a project's
 *   outcomes from order through merge and close), builder (builds the change from the
 *   architect's design), verifier (opt-in: writes the proof blindly from the order and runs
 *   it), reviewer (tries to break the result and checks tests blindly, cheap and strong judgment
 *   rungs), architect (writes each outcome's design, persistent per project), maintainer (declared
 *   for improving guild).
 *
 * work:
 *   Areas (root protocol, one per configured area) open topics, which are conversations.
 *   Conversations hold User and chief-of-staff exchanges, record decisions,
 *   gate User asks behind a clarity judgment, and open outcomes. Each outcome moves through
 *   the architect's design, size check, the lead's go, build, size check, one blind reviewer
 *   reading, merge, production seen, and no-regression close, or splits into child outcomes.
 *   A team or project that sets readers to "full" adds the verifier's proof and, on shape
 *   changes, the architect's and verifier's readings. Missed message acknowledgements
 *   open missed-ack cases. Four judgment ladders (clarity, design-size, result-size, seen)
 *   each ship with an override protocol.
 *
 * world:
 *   World checks: ci.green, production.seen, and health.no-regression. Send hook: guild.send.
 *   Each team supplies areas, projects, repos, recipes, CI checks, production checks, health
 *   measures, and provider pools through an admitted configuration.
 *
 * trail:
 *   telar's append-only trail (SQLite in the installation home at runtime, or in-memory during
 *   scenarios). The installation declares read-only queries over it; telar query <name> runs them.
 *
 * human:
 *   The User talks to the chief of staff in conversation cases, receives clarity-checked
 *   ask-brief messages, and authorizes reserved classes. Teams run telar init, telar check,
 *   and telar host. Seats run telar show, telar read, and telar answer.
 *
 * measures:
 *   Acknowledgement latency (time-to-read, time-to-ack) in modules/queries/ and judgment
 *   accuracy from telar/std. Per-repo health measures checked by health.no-regression. Account caps
 *   and spendCapUsd.
 */
import {
  compile,
  installation,
  type AnyMessageKind,
  type AnyProtocol,
  type AnyRole,
  type JsonObject,
  type JsonValue,
  type SeatLabelsDecl,
  type TelarSpecV1,
} from "telar/spec";
import { missedAckProtocol, withRungLabels } from "telar/std";
import {
  isAdmittedGuildConfig,
  projectRoster,
  resolveSettings,
  type AdmittedGuildConfig,
  type ProviderCandidate,
  type ProviderPoolConfig,
} from "../../config/index.ts";
import {
  AskBriefMessageKind,
  BriefReturnedMessageKind,
  ConversationAnsweredMessageKind,
  MISSED_ACK,
} from "../../messages/index.ts";
import { GUILD_ROLE_NAMES, type GuildRole } from "../../primitives/index.ts";
import { guildWorld, type GuildWorld } from "../../world/index.ts";
import { buildAreaProtocol } from "./area.ts";
import { clarityJudgment, clarityOverride } from "./clarity.ts";
import { conversationProtocol, escalationProtocol } from "./conversation.ts";
import { projectOutcomeConfig } from "./outcome-contracts.ts";
import { outcomeProtocol } from "./outcome-protocol.ts";
import { proofProtocol, readingProtocol } from "./reading.ts";
import { GUILD_ROLE_BINDINGS, chiefOfStaff, guildClasses, guildRoles } from "./roles.ts";
import { outcomeJudgments } from "./sizing.ts";

export {
  caseHead,
  GUILD_PROTOCOL_HEAD_FIELDS,
  MissingCaseHeadError,
  type CaseHeadField,
} from "./case-head.ts";
export { projectOutcomeConfig } from "./outcome-contracts.ts";

const defaultMessages: readonly AnyMessageKind[] = [
  AskBriefMessageKind,
  BriefReturnedMessageKind,
  ConversationAnsweredMessageKind,
];
const rungLabels: Readonly<Partial<Record<string, readonly [string, ...string[]]>>> = {
  user: ["user"],
  reviewer: ["cheap", "strong"],
};

export interface GuildInstallationOptions {
  readonly extraProtocols?: readonly AnyProtocol[];
  readonly extraMessages?: readonly AnyMessageKind[];
  readonly seatLabels?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
  readonly world?: GuildWorld;
}

function projectProviderCandidateRule(candidate: ProviderCandidate): JsonObject {
  return {
    provider: candidate.provider,
    ...(candidate.model !== undefined ? { model: candidate.model } : {}),
    ...(candidate.effort !== undefined ? { effort: candidate.effort } : {}),
    ...(candidate.providerOptions !== undefined
      ? { providerOptions: { ...candidate.providerOptions } }
      : {}),
    ...(candidate.cap !== undefined ? { cap: candidate.cap } : {}),
    ...(candidate.allowedAreas !== undefined ? { allowedAreas: [...candidate.allowedAreas] } : {}),
    ...(candidate.enabled !== undefined ? { enabled: candidate.enabled } : {}),
  };
}

function projectProviderPoolRule(pool: ProviderPoolConfig): JsonObject {
  let roles: Record<string, JsonValue> | undefined;
  if (pool.roles !== undefined) {
    roles = {};
    for (const role of GUILD_ROLE_NAMES) {
      const candidates = pool.roles[role];
      if (candidates !== undefined) {
        roles[role] = candidates.map(projectProviderCandidateRule);
      }
    }
  }
  return {
    ...(pool.default !== undefined
      ? { default: pool.default.map(projectProviderCandidateRule) }
      : {}),
    ...(roles !== undefined ? { roles } : {}),
    ...(pool.cooldownSeconds !== undefined ? { cooldownSeconds: pool.cooldownSeconds } : {}),
  };
}

function guildRules(config: AdmittedGuildConfig): JsonObject {
  const projects: Record<string, JsonObject> = {};
  for (const project of config.projects) {
    projects[project.data.id] = {
      area: project.data.area,
      repos: project.data.repos.map((repo) => ({
        id: repo.id,
        remote: repo.remote,
        defaultBranch: repo.defaultBranch,
      })),
    };
  }
  return {
    areas: config.data.areas.map((a) => a.id),
    projects,
    ...(config.data.providerPool !== undefined
      ? { providerPool: projectProviderPoolRule(config.data.providerPool) }
      : {}),
  };
}

export function guildInstallation(
  config: AdmittedGuildConfig,
  options?: GuildInstallationOptions,
): TelarSpecV1 {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("guildInstallation requires an AdmittedGuildConfig from admitGuildConfig");
  }

  const world = options?.world ?? guildWorld(config);
  const projection = projectOutcomeConfig(config, world.observers);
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

  const extraSeatLabels: Readonly<Record<string, SeatLabelsDecl | undefined>> =
    options?.seatLabels ?? {};
  const roles: readonly AnyRole[] = guildRoles.map((base) => {
    const rungs = rungLabels[base.name];
    const withRungs = rungs === undefined ? base : { ...base, ...withRungLabels(base, rungs) };
    const extra = extraSeatLabels[base.name];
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
  const findRole = (name: string): AnyRole => {
    const found = roles.find((r) => r.name === name);
    if (found === undefined) throw new Error(`Unknown guild role ${name}`);
    return found;
  };

  const dialogOptions = {
    defaultMaxExchanges,
    areaMaxExchanges,
    projectIds: Object.keys(projection.areaByProject),
  };
  const conversation = conversationProtocol(dialogOptions);
  const escalation = escalationProtocol(dialogOptions);
  const outcome = outcomeProtocol({ defaultMaxExchanges, projectMaxExchanges, projection });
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
  for (const m of options?.extraMessages ?? []) mergedMessages.set(m.name, m);

  const areaProto = buildAreaProtocol({ multiArea: config.data.areas.length > 1 });

  return compile(
    installation({
      name: "guild",
      roles,
      classes: guildClasses,
      root: areaProto,
      protocols: [
        areaProto,
        conversation,
        escalation,
        clarityJudgment.protocol,
        clarityOverride,
        outcome,
        ...outcomeJudgments.protocols,
        readingProtocol,
        proofProtocol,
        missedAck,
        ...(options?.extraProtocols ?? []),
      ],
      messages: [...mergedMessages.values()],
      roster: {
        ...projectRoster(config),
        bindings: GUILD_ROLE_BINDINGS,
        grants: world.grants,
      },
      hooks: { send: "guild.send" },
      rules: guildRules(config),
    }),
  );
}
