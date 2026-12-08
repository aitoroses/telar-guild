import {
  UpcasterError,
  defineUpcaster,
  type AnyUpcaster,
  type UpcastData,
  type UpcastFact,
  type Upcaster,
} from "telar/spec";

// Upcasters move an open case written under an older guild spec to the adopted one (ADR 0100).
// Each fills only the fields the adopted schema rejects, from the case's own data and facts.

type Rec = Readonly<Record<string, unknown>>;

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const field = (value: unknown, key: string): unknown => (isRec(value) ? value[key] : undefined);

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

/** An outcome written before awaits, awaitFrom and resultKind: awaits is [], awaitFrom is building, resultKind is its last result's kind. */
export const outcomeUpcaster: Upcaster<"guild/upcaster/outcome/1"> = defineUpcaster({
  id: "guild/upcaster/outcome/1",
  upcast: ({ data, facts }) => {
    const resultTag = facts
      .filter(
        (f) =>
          f.kind === "answer-recorded" &&
          field(f.payload, "role") === "builder" &&
          RESULT_TAGS.has(String(field(field(f.payload, "payload"), "_tag"))),
      )
      .map((f) => field(field(f.payload, "payload"), "_tag"))
      .at(-1);
    return {
      data: {
        ...data,
        ...(data["awaits"] === undefined ? { awaits: [] } : {}),
        ...(data["awaitFrom"] === undefined ? { awaitFrom: "building" } : {}),
        ...(data["resultKind"] === undefined
          ? { resultKind: resultTag === "AlreadyMet" ? "already-met" : "built" }
          : {}),
      },
    };
  },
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
 * An escalation written before awaits (or before decisions were typed): maps any old decision rows
 * with the same trail-provenance rules as conversation, and sets a missing awaits to [].
 */
export const escalationUpcaster: Upcaster<"guild/upcaster/escalation/1"> = defineUpcaster({
  id: "guild/upcaster/escalation/1",
  upcast: ({ case: caseId, data, facts }) => {
    const mapped = upcastDecisionRows(caseId, data, facts);
    return {
      data: {
        ...mapped,
        ...(mapped["awaits"] === undefined ? { awaits: [] } : {}),
      },
    };
  },
});

/** A consult written before awaits: sets a missing awaits to []. */
export const consultUpcaster: Upcaster<"guild/upcaster/consult/1"> = defineUpcaster({
  id: "guild/upcaster/consult/1",
  upcast: ({ data }) => ({
    data: {
      ...data,
      ...(data["awaits"] === undefined ? { awaits: [] } : {}),
    },
  }),
});

/** A reading written before awaits: sets a missing awaits to []. */
export const readingUpcaster: Upcaster<"guild/upcaster/reading/1"> = defineUpcaster({
  id: "guild/upcaster/reading/1",
  upcast: ({ data }) => ({
    data: {
      ...data,
      ...(data["awaits"] === undefined ? { awaits: [] } : {}),
    },
  }),
});

/** A delegation written before awaits: sets a missing awaits to []. */
export const delegationUpcaster: Upcaster<"guild/upcaster/delegation/1"> = defineUpcaster({
  id: "guild/upcaster/delegation/1",
  upcast: ({ data }) => ({
    data: {
      ...data,
      ...(data["awaits"] === undefined ? { awaits: [] } : {}),
    },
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
