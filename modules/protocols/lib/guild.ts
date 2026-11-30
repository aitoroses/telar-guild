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
 *   writes Briefs, decides non-reserved classes when the User is away), lead (runs a project's
 *   outcomes from design through merge and close), builder (writes the design and builds the
 *   change), verifier (writes the proof blindly from the order and runs it), reviewer (tries
 *   to break the result and checks tests blindly, cheap judgment rung), architect (reads
 *   designs and shape changes blindly, strong judgment rung), maintainer (declared for
 *   improving guild).
 *
 * work:
 *   Conversations (root protocol) hold User and chief-of-staff exchanges, record decisions,
 *   gate User asks behind a clarity judgment, and open outcomes. Each outcome moves through
 *   design, size check, architect review, go, build plus blind proof, size check, blind
 *   readings (reviewer, plus architect and verifier on shape changes), merge, production seen,
 *   and no-regression close, or splits into child outcomes. Missed message acknowledgements
 *   open missed-ack cases. Four judgment ladders (clarity, design-size, result-size, seen)
 *   each ship with an override protocol.
 *
 * world:
 *   World checks: ci.green, production.seen, and health.no-regression. Send hook: guild.send.
 *   Each team supplies areas, projects, repos, recipes, CI checks, production checks, health
 *   measures, seating, and account pools through an admitted configuration.
 *
 * trail:
 *   telar's append-only trail (SQLite in the installation home at runtime, or in-memory during
 *   scenarios). Read-only SQL queries over the trail live in modules/queries/.
 *
 * human:
 *   The User talks to the chief of staff in conversation cases, receives clarity-checked
 *   ask-brief messages, and authorizes reserved classes. Teams run telar init, telar check,
 *   telar adopt, and telar host. Seats run telar show, telar read, and telar answer.
 *
 * measures:
 *   Acknowledgement latency (time-to-read, time-to-ack) and judgment accuracy in
 *   modules/queries/. Per-repo health measures checked by health.no-regression. Account caps
 *   and spendCapUsd.
 */
import { compile, installation, role, type AnyRole } from "telar/spec";
import { missedAckProtocol, withRungLabels } from "telar/std";
import {
  isAdmittedGuildConfig,
  projectRoster,
  resolveSettings,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { AskBriefMessageKind, BriefReturnedMessageKind, MISSED_ACK } from "../../messages/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import { clarityJudgment, clarityOverride } from "./clarity.ts";
import { compileSpec, type CompiledSpec } from "./compile.ts";
import { conversationProtocol } from "./conversation.ts";
import { guildRosterGrants, type GuildGrantOptions } from "./grants.ts";
import { installJudgments } from "./judgment-installation.ts";
import type { JudgmentProtocol } from "./judgment-types.ts";
import { assertMessagePayloadAudience } from "./lower-schema.ts";
import { projectOutcomeConfig } from "./outcome-contracts.ts";
import { outcomeProtocol } from "./outcome-protocol.ts";
import { proofProtocol, readingProtocol } from "./reading.ts";
import { chiefOfStaff, decideAsUser, guildClasses, guildRoles } from "./roles.ts";
import { outcomeJudgments } from "./sizing.ts";
import type { MessageDecl, SeatLabelsDecl } from "./types.ts";

export {
  caseHead,
  GUILD_PROTOCOL_HEAD_FIELDS,
  MissingCaseHeadError,
  type CaseHeadField,
} from "./case-head.ts";
export { projectOutcomeConfig } from "./outcome-contracts.ts";

const messages = [AskBriefMessageKind, BriefReturnedMessageKind];
const rungLabels: Readonly<Partial<Record<string, readonly [string, ...string[]]>>> = {
  user: ["user"],
  reviewer: ["cheap"],
  architect: ["strong"],
};

export interface GuildInstallationOptions {
  readonly judgments?: readonly JudgmentProtocol[];
  readonly messages?: Readonly<Record<string, MessageDecl>>;
  readonly seatLabels?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
  readonly grants?: GuildGrantOptions;
}

export function guildInstallation(
  config: AdmittedGuildConfig,
  options?: GuildInstallationOptions,
): CompiledSpec {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("guildInstallation requires an AdmittedGuildConfig from admitGuildConfig");
  }

  const projection = projectOutcomeConfig(config);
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
    const withRungs = rungs === undefined ? base : withRungLabels(base, rungs);
    const extra = extraSeatLabels[base.name];
    if (extra === undefined) return withRungs;
    return role(withRungs.name, {
      view: withRungs.view,
      seatLabels: { ...withRungs.seatLabels, ...extra },
    });
  });
  const findRole = (name: string): AnyRole => {
    const found = roles.find((r) => r.name === name);
    if (found === undefined) throw new Error(`Unknown guild role ${name}`);
    return found;
  };

  const conversation = conversationProtocol({
    defaultMaxExchanges,
    areaMaxExchanges,
    projectIds: Object.keys(projection.areaByProject),
  });
  const outcome = outcomeProtocol({ defaultMaxExchanges, projectMaxExchanges, projection });
  const extraResponsible = Object.values(options?.messages ?? {}).flatMap((m) =>
    m.ack.kind === "none"
      ? []
      : m.ack.onMiss.flatMap((a) =>
          a.kind === "open" && a.protocol === MISSED_ACK.name && a.forRole !== chiefOfStaff.name
            ? [findRole(a.forRole)]
            : [],
        ),
  );
  const missedAck = missedAckProtocol({
    responsible: [findRole(chiefOfStaff.name), ...new Set(extraResponsible)],
  });

  const authored = compile(
    installation({
      name: "guild",
      governedBy: decideAsUser,
      roles,
      classes: guildClasses,
      root: conversation,
      protocols: [
        conversation,
        clarityJudgment.protocol,
        clarityOverride,
        outcome,
        ...outcomeJudgments.protocols,
        readingProtocol,
        proofProtocol,
        missedAck,
      ],
      messages,
      roster: {
        ...projectRoster(config),
        grants: guildRosterGrants(config, options?.grants),
      },
      hooks: { send: "guild.send" },
    }),
  );

  const spec = installJudgments(
    {
      ...authored,
      messages: { ...authored.messages, ...options?.messages },
    },
    options?.judgments ?? [],
  );

  for (const message of Object.values(spec.messages)) {
    assertMessagePayloadAudience(spec.schemas, message.payload);
  }
  return compileSpec(spec);
}
