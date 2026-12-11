import {
  append,
  cause,
  contract,
  fromAnswer,
  seat,
  t,
  type AnyTypeDef,
  type ArgInput,
  type Contract,
  type DisplaySectionInput,
  type Effect,
  type FieldRef,
  type TypeDef,
} from "telar/spec";
import { engineeringText, typedRef } from "telar/std";
import type {
  Decision,
  DecisionClass,
  DecisionOutcome,
  DecisionRecord,
  PendingOperation,
} from "../../messages/index.ts";

export const decisionOutcome: TypeDef<DecisionOutcome> = t.enum(["approve", "reject"], {
  description: "Whether the pending operation is approved or rejected",
  audience: "agent",
});

const decision: Contract<"decision", AnyTypeDef, Decision> = contract(
  "decision",
  {
    decision: engineeringText(500, "What was decided"),
    why: engineeringText(2000, "Why it was decided"),
    evidence: t.array(typedRef, {
      audience: "agent",
      description: "Typed refs to what the decision rests on, such as a design document or a PR",
    }),
    supersedes: t.optional(
      t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Id of the decision this one replaces: <answer fact id>#<index>",
      }),
    ),
  },
  { description: "One decision a role made while answering", audience: "agent" },
);

const description =
  "Decisions this answer makes, each recorded on this case for every seat below it to read; [] when it decides nothing";

// Required with [] allowed: telar fails an effect that reads a missing answer field.
export const decisionsField: TypeDef<readonly Decision[]> = t.array(decision, {
  audience: "agent",
  description,
});

export const someDecisions: TypeDef<readonly [Decision, ...Decision[]]> = t.array(decision, {
  nonEmpty: true,
  audience: "agent",
  description: "Decisions this answer makes, each recorded on this case",
});

const promotionDecision: Contract<"promotion-decision", AnyTypeDef, Decision> = contract(
  "promotion-decision",
  {
    decision: engineeringText(500, "What was decided"),
    why: engineeringText(2000, "Why it was decided"),
    evidence: t.array(typedRef, {
      nonEmpty: true,
      audience: "agent",
      description:
        "Typed refs to real passing work supporting this gate promotion (at least one required)",
    }),
    supersedes: t.optional(
      t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Id of the decision this one replaces: <answer fact id>#<index>",
      }),
    ),
  },
  { description: "One gate promotion decision carrying real-pass evidence", audience: "agent" },
);

export const promotionDecisions: TypeDef<readonly [Decision, ...Decision[]]> = t.array(
  promotionDecision,
  {
    nonEmpty: true,
    audience: "agent",
    description:
      "Promotion decisions recorded on this case, each with at least one typed evidence ref to real passing work",
  },
);

export const decisionRecord: Contract<"decision-record", AnyTypeDef, DecisionRecord> = contract(
  "decision-record",
  {
    fact: t.string({ nonEmpty: true, description: "Fact id of the answer that decided" }),
    role: t.string({ nonEmpty: true, description: "Role of the seat that decided" }),
    decisions: t.array(decision),
    operation: t.optional(t.ref<PendingOperation>("pending-op")),
    outcome: t.optional(decisionOutcome),
    class: t.optional(t.ref<DecisionClass>("decision-class")),
  },
  { description: "The decisions one answer recorded on its own case", audience: "agent" },
);

type RecordExtra = {
  readonly operation?: ArgInput<PendingOperation>;
  readonly outcome?: ArgInput<DecisionOutcome>;
  readonly class?: ArgInput<DecisionClass>;
};

export const DECISIONS_SECTION: DisplaySectionInput = Object.freeze({
  view: "decisions",
  args: Object.freeze({ case: "$case" }),
  show: Object.freeze(["ts", "role", "decision"]),
  limit: 3,
});

export const PARENT_DECISIONS_SECTION: DisplaySectionInput = Object.freeze({
  view: "decisions",
  args: Object.freeze({ case: "$parent" }),
  show: Object.freeze(["ts", "role", "decision"]),
  limit: 3,
});

export const recordDecisions = (
  field: FieldRef<string, readonly DecisionRecord[]>,
  extra: RecordExtra = {},
): Effect =>
  append(field, {
    fact: cause.fact,
    role: seat.role,
    decisions: fromAnswer("decisions"),
    ...extra,
  });
