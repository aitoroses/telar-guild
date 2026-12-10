import {
  UpcasterError,
  defineUpcaster,
  type AnyUpcaster,
  type UpcastData,
  type UpcastFact,
  type Upcaster,
} from "telar/spec";
import {
  classifyRepoRemote,
  getLastAdmittedGuildConfig,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { UNMAPPED_LEGACY_REPO } from "../../primitives/index.ts";

// Upcasters move an open case written under an older guild spec to the adopted one (ADR 0100).
// Each fills only the fields the adopted schema rejects, from the case's own data and facts.

type Rec = Readonly<Record<string, unknown>>;

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const field = (value: unknown, key: string): unknown => (isRec(value) ? value[key] : undefined);
const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  }
  if (!isRec(a) || !isRec(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]))
  );
}

const RESULT_TAGS = new Set(["Built", "AlreadyMet"]);

function stripFields(data: UpcastData, names: readonly string[]): UpcastData {
  if (!names.some((name) => Object.hasOwn(data, name))) return data;
  const out: Record<string, unknown> = {};
  const drop = new Set(names);
  for (const [key, value] of Object.entries(data)) {
    if (!drop.has(key)) out[key] = value;
  }
  return out;
}

const AWAIT_DATA_FIELDS = ["awaits", "awaitReason"] as const;
const ESCALATION_RETIRED_DATA_FIELDS = ["awaits", "awaitReason", "orderedProject"] as const;
const OUTCOME_AWAIT_DATA_FIELDS = ["awaits", "awaitReason", "awaitFrom"] as const;
const OWNER_NAME_PATTERN = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/i;

export interface OutcomeRepoResolution {
  readonly repoIds: ReadonlySet<string>;
  readonly byOwnerName: ReadonlyMap<string, string | undefined>;
  readonly byProjectAndOwnerName: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

export function outcomeRepoResolutionFromConfig(
  config: AdmittedGuildConfig,
): OutcomeRepoResolution {
  const repoIds = new Set<string>();
  const byOwnerName = new Map<string, string | undefined>();
  const byProjectAndOwnerName = new Map<string, Map<string, string>>();
  for (const project of config.projects) {
    let projectMap = byProjectAndOwnerName.get(project.data.id);
    if (projectMap === undefined) {
      projectMap = new Map<string, string>();
      byProjectAndOwnerName.set(project.data.id, projectMap);
    }
    for (const repo of project.repos) {
      repoIds.add(repo.data.id);
      const remote = classifyRepoRemote(repo.data.remote);
      if (remote["_tag"] === "GitHub") {
        const key = `${remote.owner}/${remote.name}`.toLowerCase();
        projectMap.set(key, repo.data.id);
        if (!byOwnerName.has(key)) {
          byOwnerName.set(key, repo.data.id);
        } else if (byOwnerName.get(key) !== repo.data.id) {
          byOwnerName.set(key, undefined);
        }
      }
    }
  }
  return Object.freeze({ repoIds, byOwnerName, byProjectAndOwnerName });
}

function normalizeGitHubOwnerName(raw: string): string | undefined {
  const remote = classifyRepoRemote(raw);
  if (remote["_tag"] === "GitHub") {
    return `${remote.owner}/${remote.name}`.toLowerCase();
  }
  const match = OWNER_NAME_PATTERN.exec(raw.trim());
  return match !== null ? `${match[1]}/${match[2]}`.toLowerCase() : undefined;
}

function upcastOutcomeRepo(
  data: UpcastData,
  resolution: OutcomeRepoResolution | undefined,
): UpcastData {
  if (resolution === undefined || resolution.repoIds.size === 0) return data;
  const rawRepo = data["repo"];
  if (rawRepo === undefined) return data;
  if (
    typeof rawRepo === "string" &&
    (resolution.repoIds.has(rawRepo) || rawRepo === UNMAPPED_LEGACY_REPO)
  ) {
    return data;
  }
  if (typeof rawRepo === "string") {
    const ownerName = normalizeGitHubOwnerName(rawRepo);
    if (ownerName !== undefined) {
      const project = nonEmptyString(data["project"]);
      const projectMatch =
        project !== undefined
          ? resolution.byProjectAndOwnerName.get(project)?.get(ownerName)
          : undefined;
      const resolved = projectMatch ?? resolution.byOwnerName.get(ownerName);
      if (resolved !== undefined) return { ...data, repo: resolved };
    }
  }
  return { ...data, repo: UNMAPPED_LEGACY_REPO };
}

/**
 * An outcome written before resultKind, sizeAttempt, releaseAttempt, with retired per-shape await
 * fields, or with a legacy non-id repo value: strips awaits/awaitReason/awaitFrom, maps a matching
 * owner/name repo to its installation repos[].id (or clears an unmapped value), and backfills
 * missing fields.
 */
export function createOutcomeUpcaster(
  getRepoResolution?: () => OutcomeRepoResolution | undefined,
): Upcaster<"guild/upcaster/outcome/1"> {
  return defineUpcaster({
    id: "guild/upcaster/outcome/1",
    upcast: ({ data, facts }) => {
      const cleaned = upcastOutcomeRepo(
        stripFields(data, OUTCOME_AWAIT_DATA_FIELDS),
        getRepoResolution?.(),
      );
      const needsResultKind = cleaned["resultKind"] === undefined;
      const needsSizeAttempt = cleaned["sizeAttempt"] === undefined;
      const needsReleaseAttempt = cleaned["releaseAttempt"] === undefined;
      if (!needsResultKind && !needsSizeAttempt && !needsReleaseAttempt) return { data: cleaned };
      const resultTag = needsResultKind
        ? facts
            .filter(
              (f) =>
                f.kind === "answer-recorded" &&
                field(f.payload, "role") === "builder" &&
                RESULT_TAGS.has(String(field(field(f.payload, "payload"), "_tag"))),
            )
            .map((f) => field(field(f.payload, "payload"), "_tag"))
            .at(-1)
        : undefined;
      return {
        data: {
          ...cleaned,
          ...(needsResultKind
            ? { resultKind: resultTag === "AlreadyMet" ? "already-met" : "built" }
            : {}),
          ...(needsSizeAttempt ? { sizeAttempt: "" } : {}),
          ...(needsReleaseAttempt ? { releaseAttempt: "" } : {}),
        },
      };
    },
  });
}

export const outcomeUpcaster: Upcaster<"guild/upcaster/outcome/1"> = createOutcomeUpcaster(() => {
  const cfg = getLastAdmittedGuildConfig();
  return cfg === undefined ? undefined : outcomeRepoResolutionFromConfig(cfg);
});

const isOldRow = (row: unknown): row is Rec => isRec(row) && row["rationale"] !== undefined;

const isOldAppend = (f: UpcastFact): boolean =>
  f.kind === "case-data-recorded" &&
  field(f.payload, "field") === "decisions" &&
  field(f.payload, "mode") === "append" &&
  isOldRow(field(f.payload, "value"));

function upcastDecisionRows(
  caseId: string,
  data: UpcastData,
  facts: readonly UpcastFact[],
): UpcastData {
  const rows = data["decisions"];
  if (!Array.isArray(rows) || !rows.some(isOldRow)) return data;
  const appends = facts.filter(isOldAppend);
  let k = 0;
  const decisions = rows.map((row: unknown, index) => {
    if (!isOldRow(row)) return row;
    const unmapped = (why: string) =>
      new UpcasterError("UNMAPPED_DECISION", `${caseId} decisions[${index}]: ${why}`);
    const append = appends[k++];
    if (append === undefined || !deepEqual(field(append.payload, "value"), row)) {
      throw unmapped("no decisions append on the trail holds this row");
    }
    const answer = facts.find((f) => f.batch === append.batch && f.kind === "answer-recorded");
    const role = field(answer?.payload, "role");
    if (answer === undefined || typeof role !== "string") {
      throw unmapped(`batch ${append.batch} records no answer`);
    }
    const { rationale, ...kept } = row;
    const operation = field(row, "operation");
    return {
      fact: answer.id,
      role,
      decisions: [
        {
          decision: `${String(row["outcome"])} ${String(field(operation, "_tag"))}`,
          why: rationale,
          evidence: [],
        },
      ],
      ...kept,
    };
  });
  return { ...data, decisions };
}

/**
 * A conversation written before decisions were typed: each old row {operation, outcome, rationale,
 * class} becomes the typed row, keeping which answer decided it (fact) and who (role), with the
 * decision the decisions query reads from the old row.
 */
export const conversationUpcaster: Upcaster<"guild/upcaster/conversation/1"> = defineUpcaster({
  id: "guild/upcaster/conversation/1",
  upcast: ({ case: caseId, data, facts }) => ({
    data: upcastDecisionRows(caseId, data, facts),
  }),
});

/**
 * An escalation written before decisions were typed or with retired await / orderedProject fields:
 * maps any old decision rows with the same trail-provenance rules as conversation, and strips
 * awaits, awaitReason, and orderedProject.
 */
export const escalationUpcaster: Upcaster<"guild/upcaster/escalation/1"> = defineUpcaster({
  id: "guild/upcaster/escalation/1",
  upcast: ({ case: caseId, data, facts }) => ({
    data: stripFields(upcastDecisionRows(caseId, data, facts), ESCALATION_RETIRED_DATA_FIELDS),
  }),
});

/** A consult written with retired per-shape await fields: strips awaits/awaitReason. */
export const consultUpcaster: Upcaster<"guild/upcaster/consult/1"> = defineUpcaster({
  id: "guild/upcaster/consult/1",
  upcast: ({ data }) => ({
    data: stripFields(data, AWAIT_DATA_FIELDS),
  }),
});

/**
 * A reading written with retired per-shape await fields or before outcome/outcomeTitle: strips
 * awaits/awaitReason and backfills outcome from case-opened.parent (fallback project) and
 * outcomeTitle from project (fallback "outcome").
 */
export const readingUpcaster: Upcaster<"guild/upcaster/reading/1"> = defineUpcaster({
  id: "guild/upcaster/reading/1",
  upcast: ({ data, facts }) => {
    const cleaned = stripFields(data, AWAIT_DATA_FIELDS);
    const hasOutcome = cleaned["outcome"] !== undefined;
    const hasOutcomeTitle = cleaned["outcomeTitle"] !== undefined;
    if (hasOutcome && hasOutcomeTitle) return { data: cleaned };
    const openedParent = nonEmptyString(
      field(facts.find((f) => f.kind === "case-opened")?.payload, "parent"),
    );
    const projectFallback = nonEmptyString(cleaned["project"]);
    return {
      data: {
        ...cleaned,
        ...(hasOutcome ? {} : { outcome: openedParent ?? projectFallback ?? "outcome" }),
        ...(hasOutcomeTitle ? {} : { outcomeTitle: projectFallback ?? "outcome" }),
      },
    };
  },
});

/** A delegation written with retired per-shape await fields: strips awaits/awaitReason. */
export const delegationUpcaster: Upcaster<"guild/upcaster/delegation/1"> = defineUpcaster({
  id: "guild/upcaster/delegation/1",
  upcast: ({ data }) => ({
    data: stripFields(data, AWAIT_DATA_FIELDS),
  }),
});

/** Every upcaster guild declares, in registration order. */
export const GUILD_UPCASTERS: readonly AnyUpcaster[] = [
  outcomeUpcaster,
  conversationUpcaster,
  escalationUpcaster,
  consultUpcaster,
  readingUpcaster,
  delegationUpcaster,
];
