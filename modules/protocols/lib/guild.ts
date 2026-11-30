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
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { compile, installation } from "telar/spec";
import { withRungLabels } from "telar/std";
import {
  isAdmittedGuildConfig,
  resolveSettings,
  seenPath,
  type AdmittedGuildConfig,
  type SeenPath,
} from "../../config/index.ts";
import * as M from "../../messages/index.ts";
import {
  GUILD_ROLE_NAMES,
  type GuildProjectProtocol,
  type GuildRole,
} from "../../primitives/index.ts";
import * as B from "./builder.ts";
import { clarityJudgment, clarityOverride } from "./clarity.ts";
import { GUILD_CLASSES, guildClassName } from "./classes.ts";
import { compileSpec, type CompiledSpec } from "./compile.ts";
import { CONVERSATION_PROTOCOL_NAME, conversationProtocol } from "./conversation.ts";
import type { CaseHeadField } from "./field-table.ts";
import { guildRosterGrants, type GuildGrantOptions } from "./grants.ts";
import type { JudgmentProtocol } from "./judgment-types.ts";
import { installJudgments } from "./judgment-installation.ts";
import { assertMessagePayloadAudience, lowerEffectSchema } from "./lower-schema.ts";
import { compileMissedAckFields, missedAckProtocol } from "./missed-ack.ts";
import type { OutcomeConfigProjection } from "./outcome-contracts.ts";
import { outcomeProtocol } from "./outcome-protocol.ts";
import { READING_HEAD_FIELD, compileReadingAndProof } from "./reading.ts";
import {
  GUILD_ROLES,
  acceptRegression,
  architect,
  builder,
  chiefOfStaff,
  decideAsUser,
  decisionClasses,
  go,
  lead,
  merge,
  reviewer,
  user,
  verifier,
} from "./roles.ts";
import { OUTCOME_JUDGMENT_HEAD_FIELDS, outcomeJudgments } from "./sizing.ts";
import type {
  MessageDecl,
  PositiveInt,
  ProtocolDecl,
  RoleDecl,
  RosterCap,
  SchemaName,
  SeatBindingDecl,
  SeatLabelsDecl,
  TypeSchema,
} from "./types.ts";

const NAMED_MESSAGE_SCHEMAS: readonly (readonly [string, Schema.Top])[] = [
  ["typed-ref", M.StdTypedRefSchema],
  ["brief-option", M.StdBriefOptionSchema],
  ["brief-recommendation", M.StdBriefRecommendationSchema],
  ["std-brief", M.StdBriefSchema],
  ["decision-class", M.DecisionClassSchema],
  ["non-reserved-op", M.NonReservedOperationSchema],
  ["approve-spend-op", M.ApproveSpendOpSchema],
  ["grant-credential-op", M.GrantCredentialOpSchema],
  ["send-external-message-op", M.SendExternalMessageOpSchema],
  ["remove-contract-op", M.RemoveContractOpSchema],
  ["pending-op", M.PendingOperationSchema],
  ["recorded-decision", M.RecordedDecisionSchema],
];

const EXTRA_SCHEMAS: readonly (readonly [string, Schema.Top])[] = [
  ["missed-ack-answer", M.MissedAckAnswerSchema],
];

function compileGuildSchemas(
  messages: Readonly<Record<string, MessageDecl>>,
  authoredSchemas: Readonly<Record<string, TypeSchema>>,
) {
  const refs = new Map<Schema.Top, SchemaName>(
    NAMED_MESSAGE_SCHEMAS.map(([k, s]) => [s, B.schemaName(k)]),
  );
  const missedAckFields = compileMissedAckFields({ refs });
  const reading = compileReadingAndProof();
  const schemas: Record<string, TypeSchema> = {
    "missed-ack-open-data": missedAckFields.openData,
    "missed-ack-data": missedAckFields.data,
    ...reading.schemas,
    ...authoredSchemas,
  };
  for (const [k, s] of [...NAMED_MESSAGE_SCHEMAS, ...EXTRA_SCHEMAS]) {
    if (!Object.hasOwn(schemas, k)) {
      schemas[k] = lowerEffectSchema(s, { refs });
    }
  }
  for (const msg of Object.values(messages)) {
    assertMessagePayloadAudience(schemas, msg.payload);
  }
  return { schemas, missedAckFields, reading };
}

export function projectOutcomeConfig(config: AdmittedGuildConfig): OutcomeConfigProjection {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError(
      "projectOutcomeConfig requires an AdmittedGuildConfig from admitGuildConfig",
    );
  }
  const maxReopenRounds: Record<string, PositiveInt> = {};
  const seenBy: Record<string, SeenPath> = {};
  const areaByProject: Record<string, string> = {};
  const regressionClassByProject: Record<string, "accept-regression" | "decide-as-user"> = {};
  for (const project of config.projects) {
    const settings = resolveSettings(config, {
      areaId: project.data.area,
      projectId: project.data.id,
    });
    maxReopenRounds[project.data.id] = B.positiveInt(settings.maxReopenRounds.value);
    seenBy[project.data.id] = seenPath(project);
    areaByProject[project.data.id] = project.data.area;
    regressionClassByProject[project.data.id] = settings.allowNoRegressionOverride.value
      ? "accept-regression"
      : "decide-as-user";
  }
  return Object.freeze({
    defaultMaxReopenRounds: B.positiveInt(config.data.defaults.maxReopenRounds),
    maxReopenRounds: Object.freeze(maxReopenRounds),
    seenBy: Object.freeze(seenBy),
    defaultArea: config.data.areas[0]?.id ?? "default",
    areaByProject: Object.freeze(areaByProject),
    defaultRegressionClass: config.data.defaults.allowNoRegressionOverride
      ? "accept-regression"
      : "decide-as-user",
    regressionClassByProject: Object.freeze(regressionClassByProject),
  });
}

export interface GuildInstallationOptions {
  readonly judgments?: readonly JudgmentProtocol[];
  readonly messages?: Readonly<Record<string, MessageDecl>>;
  readonly seatLabels?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
  readonly grants?: GuildGrantOptions;
}

function mergeRoleSeatLabels(
  ...layers: readonly (Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>> | undefined)[]
): Readonly<Record<string, RoleDecl>> {
  const roles: Record<string, RoleDecl> = { ...GUILD_ROLES };
  for (const extra of layers) {
    if (extra === undefined) continue;
    for (const [role, labels] of Object.entries(extra)) {
      const base = roles[role];
      if (base === undefined || labels === undefined) continue;
      const merged: Record<string, readonly [string, ...string[]]> = { ...base.seatLabels };
      for (const [key, values] of Object.entries(labels)) {
        const [first, ...rest] = [...new Set([...(merged[key] ?? []), ...values])];
        if (first !== undefined) merged[key] = [first, ...rest];
      }
      roles[role] = { ...base, seatLabels: merged };
    }
  }
  return roles;
}

export function guildInstallation(
  config: AdmittedGuildConfig,
  options?: GuildInstallationOptions,
): CompiledSpec {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("guildInstallation requires an AdmittedGuildConfig from admitGuildConfig");
  }
  const projection = projectOutcomeConfig(config);
  const defaultMaxExchanges = B.positiveInt(config.data.defaults.maxExchangesPerConversation);
  const areaMaxExchanges: Record<string, PositiveInt> = Object.fromEntries(
    config.data.areas.map((a) => [
      a.id,
      B.positiveInt(resolveSettings(config, { areaId: a.id }).maxExchangesPerConversation.value),
    ]),
  );
  const projectMaxExchanges: Record<string, PositiveInt> = Object.fromEntries(
    config.projects.map((p) => [
      p.data.id,
      B.positiveInt(
        resolveSettings(config, { areaId: p.data.area, projectId: p.data.id })
          .maxExchangesPerConversation.value,
      ),
    ]),
  );
  const seating: Record<string, SeatBindingDecl> = {};
  for (const role of GUILD_ROLE_NAMES) {
    const b = config.data.seating[role];
    if (b === undefined) continue;
    seating[role] = {
      provider: b.provider,
      model: b.model,
      effort: b.effort,
      ...(b.fallback !== undefined
        ? {
            fallback: {
              provider: b.fallback.provider,
              model: b.fallback.model,
              effort: b.fallback.effort,
            },
          }
        : {}),
    };
  }
  const caps: Record<string, RosterCap> = Object.fromEntries(
    config.data.accounts.map((a) => [a.id, B.rosterCap(a.cap)]),
  );
  const conversation = conversationProtocol({
    defaultMaxExchanges,
    areaMaxExchanges,
    projectIds: Object.keys(projection.areaByProject),
  });
  const outcome = outcomeProtocol({
    defaultMaxExchanges,
    projectMaxExchanges,
    projection,
  });
  // Merge the authored conversation, clarity, outcome, and sizing/seen protocols with the remaining wire declarations.
  const authored = compile(
    installation({
      name: "guild",
      governedBy: decideAsUser,
      roles: [
        withRungLabels(user, ["user"]),
        chiefOfStaff,
        lead,
        builder,
        verifier,
        withRungLabels(reviewer, ["cheap"]),
        withRungLabels(architect, ["strong"]),
      ],
      classes: [...decisionClasses, go, merge, acceptRegression],
      root: conversation,
      protocols: [
        conversation,
        clarityJudgment.protocol,
        clarityOverride,
        outcome,
        ...outcomeJudgments.protocols,
      ],
      roster: { seating: {}, caps: {}, grants: {} },
    }),
  );
  const messages = { ...authored.messages, ...options?.messages };
  const { schemas, missedAckFields, reading } = compileGuildSchemas(messages, authored.schemas);
  const compiledOutcome = authored.protocols["outcome"];
  if (compiledOutcome === undefined) throw new Error("Missing compiled protocol outcome");
  const orderProtocols: { readonly [P in GuildProjectProtocol]: ProtocolDecl } = {
    outcome: compiledOutcome,
  };
  const baseProtocols = {
    ...authored.protocols,
    ...orderProtocols,
    ...reading.protocols,
  };
  const allAcks = [
    ...Object.values(messages).map((m) => m.ack),
    ...Object.values(baseProtocols).flatMap((p) => Object.values(p.acks ?? {})),
  ];
  const authoredSeatLabels: Partial<Record<GuildRole, SeatLabelsDecl>> = {};
  for (const roleName of GUILD_ROLE_NAMES) {
    const labels = authored.roles[roleName]?.seatLabels;
    if (labels !== undefined) authoredSeatLabels[roleName] = labels;
  }
  const spec = installJudgments(
    {
      name: B.specName("guild"),
      governedBy: guildClassName("decide-as-user"),
      schemas,
      checks: { ...reading.checks, ...authored.checks },
      classes: GUILD_CLASSES,
      roles: mergeRoleSeatLabels(authoredSeatLabels, options?.seatLabels),
      messages,
      root: B.protocolName(CONVERSATION_PROTOCOL_NAME),
      protocols: {
        ...baseProtocols,
        "missed-ack": missedAckProtocol(missedAckFields, allAcks),
      },
      roster: B.rosterDecl({
        seating,
        caps,
        spendCapUsd: B.positiveNumber(config.data.defaults.spendCapUsd),
        grants: guildRosterGrants(config, options?.grants),
      }),
      hooks: { send: B.namespacedId("guild.send") },
    },
    options?.judgments ?? [],
  );
  return compileSpec(spec);
}

export const GUILD_PROTOCOL_HEAD_FIELDS: Readonly<Record<string, CaseHeadField>> = Object.freeze({
  outcome: { field: "head", required: false },
  ...OUTCOME_JUDGMENT_HEAD_FIELDS,
  ...(READING_HEAD_FIELD !== undefined ? { reading: READING_HEAD_FIELD } : {}),
});

export class MissingCaseHeadError extends Error {
  override readonly name: string = "MissingCaseHeadError";
  readonly code = "MISSING_CASE_HEAD" as const;
  readonly caseId: string;
  readonly protocol: string;
  readonly field: string;
  constructor(caseId: string, protocol: string, field: string) {
    super(`case ${caseId} (${protocol}) is missing head field "${field}"`);
    this.caseId = caseId;
    this.protocol = protocol;
    this.field = field;
  }
}

const decodeHead = Schema.decodeUnknownResult(M.Head);

export function caseHead(c: {
  readonly id: string;
  readonly protocol: string;
  readonly data: Readonly<Record<string, unknown>>;
}): M.Head | undefined {
  const decl = GUILD_PROTOCOL_HEAD_FIELDS[c.protocol];
  if (decl === undefined) return undefined;
  const raw = c.data[decl.field];
  if (raw === undefined) {
    if (decl.required) throw new MissingCaseHeadError(c.id, c.protocol, decl.field);
    return undefined;
  }
  const parsed = decodeHead(raw);
  if (Result.isFailure(parsed)) throw new MissingCaseHeadError(c.id, c.protocol, decl.field);
  return parsed.success;
}
