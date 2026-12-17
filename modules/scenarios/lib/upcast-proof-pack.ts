import { GO } from "./delivery-decisions.ts";
import { absent, type TelarScenarioV1 } from "telar/scenario";
import type { TelarSpecV1 } from "telar/spec";
import { decisions } from "../../queries/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { READY_BREAK, SMALL_DESIGN, bindChild, outcomeFixture } from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "guild declares upcasters so the last pinned cases move", written from its
// doneWhen, invariants and outOfScope alone. A case written under the previous guild spec adopts
// the current spec only with its upcaster. Each scenario starts under legacySpec(), the current
// compiled spec patched back to the old data shapes, drives a case to the shape c-000502 and
// c-000126 have on the live trail, adopts the current spec, and then carries on under it. A mutant
// adopts the same spec with the protocol's upcaster removed and must fail, because the case then
// stays pinned to the old spec.

type Rec = Record<string, unknown>;

const cfg = outcomeFixture([{ id: "beta" }]);
const PROJECT = "beta";
const REPO = "beta-svc";
const HEAD = "head-main";
const step = (from: string, to: string) => ({ kind: "step-taken", case: "$o1", from, to }) as const;

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const rec = (value: unknown): Rec => {
  if (!isRec(value)) throw new Error("upcast proof: expected an object in the compiled spec");
  return value;
};
const list = (value: unknown): Rec[] => {
  if (!Array.isArray(value) || !value.every(isRec)) {
    throw new Error("upcast proof: expected a list of objects in the compiled spec");
  }
  return value;
};

/** The current compiled spec of the guild installation, upcasters included. */
export function currentSpec(): TelarSpecV1 {
  return guildInstallation(cfg());
}

const isSpec = (value: unknown): value is TelarSpecV1 =>
  isRec(value) && isRec(value["protocols"]) && isRec(value["schemas"]);
const cloneSpec = (): TelarSpecV1 => {
  const copy: unknown = JSON.parse(JSON.stringify(currentSpec()));
  if (!isSpec(copy)) throw new Error("upcast proof: the compiled spec is not a spec");
  return copy;
};

/** The current spec with one protocol's upcaster removed: the case it governs stays pinned. */
export function withoutUpcaster(
  protocol: "outcome" | "conversation" | "escalation" | "consult",
): TelarSpecV1 {
  const spec = currentSpec();
  const original = spec.protocols[protocol];
  if (original?.upcaster === undefined) throw new Error(`missing upcaster for ${protocol}`);
  const { upcaster: _removed, ...mutant } = original;
  return { ...spec, protocols: { ...spec.protocols, [protocol]: mutant } };
}

const OUTCOME_ONLY_FIELDS = ["resultKind"];

/**
 * The outcome protocol as it was before it kept its result kind: no resultKind, and an
 * AlreadyMet result that goes on to merging like a built one.
 */
function legacyOutcome(spec: Rec): void {
  const protocols = rec(spec["protocols"]);
  const outcome = rec(protocols["outcome"]);
  delete outcome["upcaster"];
  delete outcome["withdraw"];
  const gone = new Set([
    "already-met-released",
    "already-met-merge-requested-released",
    "reconcile-stack",
    "grant-extra-stack-reconcile",
  ]);
  outcome["steps"] = list(outcome["steps"])
    .filter((s) => !gone.has(String(s["name"])))
    .map((s) => {
      if (s["name"] === "to-merge") return { ...s, needs: [] };
      const needs =
        s["name"] === "merge-requested-loop-escalation" && Array.isArray(s["needs"])
          ? s["needs"].map((n: unknown): unknown => {
              if (isRec(n) && n["kind"] === "any" && Array.isArray(n["of"])) {
                const first: unknown = n["of"][0];
                return first;
              }
              return n;
            })
          : s["needs"];
      const then = list(s["then"] ?? []).filter(
        (t) => !OUTCOME_ONLY_FIELDS.includes(String(t["targetField"])),
      );
      const mapped = then.map((t) => {
        const map = t["dataMap"] === undefined ? undefined : rec(t["dataMap"]);
        return map === undefined || map["resultKind"] === undefined
          ? t
          : { ...t, dataMap: { ...map, resultKind: { $literal: "already-met" } } };
      });
      return { ...s, ...(needs !== undefined ? { needs } : {}), then: mapped };
    });
  const schemas = rec(spec["schemas"]);
  const fields = rec(rec(schemas["outcome-data"])["fields"]);
  const managed = rec(outcome["engineManagedFields"]);
  fields["approvedDesignSize"] = { schema: { kind: "number", integer: true, min: 0 } };
  fields["sizeAttempt"] = { schema: { kind: "string" } };
  managed["approvedDesignSize"] = { default: 1000, allowFromParentEffect: false };
  managed["sizeAttempt"] = { default: "", allowFromParentEffect: false };
  for (const name of OUTCOME_ONLY_FIELDS) {
    delete fields[name];
    delete managed[name];
  }
}

/**
 * The conversation protocol as it was before decisions were typed answer fields: a decision row
 * is {operation, outcome, rationale, class}, with no fact, role or decisions list, and the
 * deciding answers carry a rationale instead of decisions.
 */
function legacyConversation(spec: Rec): void {
  const protocols = rec(spec["protocols"]);
  const schemas = rec(spec["schemas"]);
  const text = { schema: { kind: "string", nonEmpty: true } };
  schemas["legacy-decision-row"] = {
    kind: "struct",
    fields: {
      operation: { schema: { kind: "ref", schema: "pending-op" }, optional: true },
      outcome: { schema: { kind: "enum", values: ["approve", "reject"] }, optional: true },
      rationale: text,
      class: { schema: { kind: "ref", schema: "decision-class" }, optional: true },
    },
  };
  for (const [name, data] of [
    ["conversation", "conversation-data"],
    ["escalation", "escalation-data"],
  ] as const) {
    const protocol = rec(protocols[name]);
    delete protocol["upcaster"];
    rec(rec(rec(schemas[data])["fields"])["decisions"])["schema"] = {
      kind: "array",
      item: { kind: "ref", schema: "legacy-decision-row" },
    };
    protocol["steps"] = list(protocol["steps"]).map((s) => ({
      ...s,
      needs:
        s["name"] === "decide-non-reserved"
          ? list(s["needs"] ?? []).map((n) =>
              n["kind"] === "answer" ? { ...n, roles: ["user", "chief-of-staff"] } : n,
            )
          : s["needs"],
      then: list(s["then"] ?? []).flatMap((t) => {
        if (t["targetField"] !== "decisions") return [t];
        const map = rec(t["valueMap"]);
        if (map["operation"] === undefined) return [];
        const { fact: _fact, role: _role, decisions: _decisions, ...rest } = map;
        return [{ ...t, valueMap: { ...rest, rationale: { $answer: "rationale" } } }];
      }),
    }));
  }
  for (const answer of ["talking-answer", "waiting-on-you-answer"]) {
    const variants = rec(rec(schemas[answer])["variants"]);
    for (const variant of Object.values(variants)) {
      const fields = rec(rec(variant)["fields"]);
      if (fields["decisions"] === undefined || fields["outcome"] === undefined) continue;
      delete fields["decisions"];
      fields["rationale"] = text;
    }
  }
}

/** Escalation and consult as they were when ADR 0105 kept awaits/awaitReason on case data. */
function legacyEscalationAndConsult(spec: Rec): void {
  const protocols = rec(spec["protocols"]);
  const schemas = rec(spec["schemas"]);
  for (const [name, data] of [
    ["escalation", "escalation-data"],
    ["consult", "consult-data"],
  ] as const) {
    const protocol = rec(protocols[name]);
    delete protocol["upcaster"];
    const fields = rec(rec(schemas[data])["fields"]);
    const managed = rec(protocol["engineManagedFields"]);
    fields["awaits"] = { schema: { kind: "array", item: { kind: "string", brand: "CaseRef" } } };
    managed["awaits"] = { default: [], allowFromParentEffect: false };
    if (name === "escalation") {
      protocol["steps"] = list(protocol["steps"]).map((s) => ({
        ...s,
        then: list(s["then"] ?? []).map((t) => {
          if (t["kind"] !== "open-child" || t["under"] === undefined) return t;
          const { under: _under, ...rest } = t;
          return rest;
        }),
      }));
    }
  }
}

function stripV3DisplayAndBriefs(spec: Rec): void {
  for (const proto of Object.values(rec(spec["protocols"]))) {
    delete rec(proto)["display"];
  }
  for (const role of Object.values(rec(spec["roles"]))) {
    delete rec(role)["brief"];
  }
}

/** The current compiled spec patched back to the data shapes the live cases were written under. */
export function legacySpec(): TelarSpecV1 {
  const spec = cloneSpec();
  const root = rec(spec);
  stripV3DisplayAndBriefs(root);
  legacyOutcome(root);
  legacyConversation(root);
  legacyEscalationAndConsult(root);
  return spec;
}

const metBy = { kind: "commit", id: HEAD, title: "Order already met on the default branch" };
const ALREADY_MET = { _tag: "AlreadyMet", repo: REPO, head: HEAD, metBy } as const;
const ACCEPT = { _tag: "Accept", decisions: [] } as const;

/** An AlreadyMet outcome in `reading` under the legacy spec, then the adoption of `target`. */
function alreadyMetOutcome(
  spec: TelarSpecV1,
  id: string,
  title: string,
  target: TelarSpecV1,
): TelarScenarioV1 {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-12")],
    origin: { kind: "plugin-config", config: cfg(), spec },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title,
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ALREADY_MET },
      {
        bind: { $m_rev: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading" },
          // The old shape: the case holds neither awaits nor resultKind.
          data: { $o1: { head: HEAD, metBy, approvedDesignSize: 1000, sizeAttempt: "" } },
        },
      },
    )
    .adopt(
      { spec: target },
      {
        expect: {
          states: { $o1: "reading" },
          data: {
            $o1: {
              resultKind: "already-met",
              head: HEAD,
              metBy,
              approvedDesignSize: absent,
              sizeAttempt: absent,
            },
          },
        },
      },
    )
    .bindSeat("$rev_m", { binding: "case", role: "reviewer", case: "$m_rev" })
    .answer({ case: "$m_rev", seat: "$rev_m", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: ACCEPT },
      {
        expect: {
          states: { $o1: "seen-checking" },
          trail: {
            scope: "step",
            contains: [step("reading", "accepted"), step("accepted", "released")],
            absent: [
              { kind: "step-taken", case: "$o1", to: "merging" },
              { kind: "step-taken", case: "$o1", to: "merge-requested" },
            ],
          },
        },
      },
    )
    .build();
}

const SET_PRIORITY = { _tag: "SetPriority", project: PROJECT, level: "high" } as const;
const SCHEDULE = { _tag: "ScheduleWindow", project: PROJECT, window: "next" } as const;

/** A conversation with two old decision rows, decided by two roles, then the adoption of `target`. */
function conversationWithOldRows(
  spec: TelarSpecV1,
  id: string,
  title: string,
  target: TelarSpecV1,
): TelarScenarioV1 {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-3")],
    origin: { kind: "plugin-config", config: cfg(), spec },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$c1", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Priorities",
        doneWhen: "Priorities decided",
        area: PROJECT,
        notes: [],
      },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$c1",
        seat: "$user",
        payload: {
          _tag: "DecideNonReserved",
          operation: SET_PRIORITY,
          outcome: "approve",
          rationale: "Beta reliability comes first",
        },
      },
      { expect: { states: { $c1: "talking" } } },
    )
    .roleAvailability({ role: "user", available: false, reason: "away" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "DecideNonReserved",
          operation: SCHEDULE,
          outcome: "reject",
          rationale: "Not before the release",
        },
      },
      { expect: { states: { $c1: "talking" } } },
    )
    .adopt(
      { spec: target },
      {
        expect: {
          states: { $c1: "talking" },
          data: {
            $c1: {
              decisions: [
                {
                  fact: "f-000006",
                  role: "user",
                  decisions: [
                    { decision: "approve SetPriority", why: "Beta reliability comes first" },
                  ],
                  operation: SET_PRIORITY,
                  outcome: "approve",
                  class: "decide-as-user",
                },
                {
                  fact: "f-000011",
                  role: "chief-of-staff",
                  decisions: [{ decision: "reject ScheduleWindow", why: "Not before the release" }],
                  operation: SCHEDULE,
                  outcome: "reject",
                  class: "decide-as-user",
                },
              ],
            },
          },
        },
      },
    )
    .build();
}

/**
 * An escalation in `closing` (held open by a child outcome) written before `awaits`, then the
 * adoption of `target`. Mirrors live case c-000638.
 */
function closingEscalation(
  spec: TelarSpecV1,
  id: string,
  title: string,
  target: TelarSpecV1,
): TelarScenarioV1 {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-12")],
    origin: { kind: "plugin-config", config: cfg(), spec },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Parent outcome",
          doneWhen: "Checks green",
          subtraction: "Remove old code",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Follow-up before closing",
          doneWhen: "Follow-up decided",
          area: PROJECT,
          question: "Need a follow-up outcome before closing",
        },
      },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $esc: "talking" } } },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: PROJECT,
          title: "Follow-up work",
          doneWhen: "Follow-up done",
          subtraction: "Remove workaround",
          decisions: [],
        },
      },
      { expect: { states: { $esc: "talking" } } },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Handed off to follow-up outcome" },
      },
      { expect: { states: { $esc: "closing" } } },
    )
    .adopt(
      { spec: target },
      {
        expect: {
          states: { $esc: "closing" },
          data: { $esc: { awaits: absent, project: PROJECT } },
        },
      },
    )
    .build();
}

const CONSULT_QUESTION = {
  id: "q1",
  prompt: "Keep the existing check or tighten it?",
  options: [
    { label: "Tighten", detail: "Reject missing upcasters" },
    { label: "Keep", detail: "Leave existing check" },
  ],
  multiSelect: false,
} as const;

/** A consult in `asked` written before `awaits`, then the adoption of `target`. */
function askedConsult(
  spec: TelarSpecV1,
  id: string,
  title: string,
  target: TelarSpecV1,
): TelarScenarioV1 {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-12")],
    origin: { kind: "plugin-config", config: cfg(), spec },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Consult parent",
          doneWhen: "Checks green",
          subtraction: "Remove old code",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer({ case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o1", seat: "$lead", payload: GO })
    .answer(
      { case: "$o1", seat: "$builder", payload: { _tag: "Ask", questions: [CONSULT_QUESTION] } },
      { bind: { $c1: bindChild("consult") }, expect: { states: { $c1: "asked" } } },
    )
    .adopt(
      { spec: target },
      {
        expect: {
          states: { $c1: "asked" },
          data: {
            $c1: { awaits: absent, project: PROJECT, asker: "builder", owner: "architect" },
          },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$architect",
        payload: {
          _tag: "Answer",
          answers: [{ questionId: "q1", choice: ["Tighten"] }],
          decisions: [],
        },
      },
      { expect: { states: { $c1: "answered", $o1: "building" } } },
    )
    .build();
}

const OUTCOME_ID = "guild/story-12-upcast-moves-an-already-met-outcome-and-accept-releases-it";
const OUTCOME_TITLE =
  "Story 12: an AlreadyMet outcome written before resultKind adopts the current spec with its upcaster, and Accept then releases it";
const CONVERSATION_ID = "guild/story-3-upcast-maps-old-decision-rows-keeping-who-and-which-answer";
const CONVERSATION_TITLE =
  "Story 3: a conversation with old decision rows adopts the current spec with its upcaster, and each row keeps who decided and which answer";
const ESCALATION_ID = "guild/story-12-upcast-moves-a-closing-escalation";
const ESCALATION_TITLE =
  "Story 12: an escalation in closing with retired awaits adopts the current spec with its upcaster stripping awaits";
const CONSULT_ID = "guild/story-12-upcast-moves-an-asked-consult";
const CONSULT_TITLE =
  "Story 12: a consult in asked with retired awaits adopts the current spec with its upcaster stripping awaits and answers under it";

export function buildUpcastProofScenarios(): readonly NamedScenarioFile[] {
  const legacy = legacySpec();
  return [
    {
      fileName: "611-story-12-upcast-moves-an-already-met-outcome.scenario.json",
      scenario: alreadyMetOutcome(legacy, OUTCOME_ID, OUTCOME_TITLE, currentSpec()),
    },
    {
      fileName: "612-story-3-upcast-maps-old-decision-rows.scenario.json",
      scenario: conversationWithOldRows(legacy, CONVERSATION_ID, CONVERSATION_TITLE, currentSpec()),
      queryProofs: [
        {
          view: decisions,
          args: { case: "c-000001" },
          rows: [
            {
              ts: 1767225600000,
              case: "c-000001",
              role: "chief-of-staff",
              id: "f-000011#0",
              decision: "reject ScheduleWindow",
              why: "Not before the release",
              evidence: [],
              supersedes: null,
            },
            {
              ts: 1767225600000,
              case: "c-000001",
              role: "user",
              id: "f-000006#0",
              decision: "approve SetPriority",
              why: "Beta reliability comes first",
              evidence: [],
              supersedes: null,
            },
          ],
        },
      ],
    },
    {
      fileName: "613-story-12-mutant-no-outcome-upcaster-leaves-the-outcome-pinned.scenario.json",
      scenario: alreadyMetOutcome(
        legacy,
        `${OUTCOME_ID}-mutant`,
        `${OUTCOME_TITLE} (mutant without the upcaster)`,
        withoutUpcaster("outcome"),
      ),
      failsWith: "steps[7] data.$o1:",
    },
    {
      fileName:
        "614-story-3-mutant-no-conversation-upcaster-leaves-the-conversation-pinned.scenario.json",
      scenario: conversationWithOldRows(
        legacy,
        `${CONVERSATION_ID}-mutant`,
        `${CONVERSATION_TITLE} (mutant without the upcaster)`,
        withoutUpcaster("conversation"),
      ),
      failsWith: "steps[6] data.$c1:",
    },
    {
      fileName: "624-story-12-upcast-moves-a-closing-escalation.scenario.json",
      scenario: closingEscalation(legacy, ESCALATION_ID, ESCALATION_TITLE, currentSpec()),
    },
    {
      fileName:
        "625-story-12-mutant-no-escalation-upcaster-leaves-closing-escalation-pinned.scenario.json",
      scenario: closingEscalation(
        legacy,
        `${ESCALATION_ID}-mutant`,
        `${ESCALATION_TITLE} (mutant without the upcaster)`,
        withoutUpcaster("escalation"),
      ),
      failsWith: "steps[8] data.$esc:",
    },
    {
      fileName: "626-story-12-upcast-moves-an-asked-consult.scenario.json",
      scenario: askedConsult(legacy, CONSULT_ID, CONSULT_TITLE, currentSpec()),
    },
    {
      fileName: "627-story-12-mutant-no-consult-upcaster-leaves-asked-consult-pinned.scenario.json",
      scenario: askedConsult(
        legacy,
        `${CONSULT_ID}-mutant`,
        `${CONSULT_TITLE} (mutant without the upcaster)`,
        withoutUpcaster("consult"),
      ),
      failsWith: "steps[7] data.$c1:",
    },
  ];
}
