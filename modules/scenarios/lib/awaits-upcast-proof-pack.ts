import type { TelarScenarioV1 } from "telar/scenario";
import type { TelarSpecV1 } from "telar/spec";
import { SMALL_DESIGN, bindChild, outcomeConfig } from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { currentSpec, legacySpec } from "./upcast-proof-pack.ts";

// Proof for the order "an upcaster for the awaits field on escalation and consult data" (c-000660),
// written from its doneWhen, invariants and outOfScope alone. An escalation and a consult opened
// before the awaits field existed adopt the current spec with awaits set to [] and every other field
// kept, then carry on under it, so telar check prints no PINNED line for them. A mutant adopts the
// same spec with one protocol's upcaster removed and must fail: the case stays pinned.

type Rec = Record<string, unknown>;

const PROJECT = "beta";
const cfg = outcomeConfig([{ id: PROJECT }]);

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const rec = (value: unknown): Rec => {
  if (!isRec(value))
    throw new Error("awaits upcast proof: expected an object in the compiled spec");
  return value;
};
const list = (value: unknown): Rec[] => {
  if (!Array.isArray(value) || !value.every(isRec)) {
    throw new Error("awaits upcast proof: expected a list of objects in the compiled spec");
  }
  return value;
};
const strings = (value: unknown): string[] => {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new Error("awaits upcast proof: expected a list of strings in the compiled spec");
  }
  return value;
};
const isSpec = (value: unknown): value is TelarSpecV1 =>
  isRec(value) && isRec(value["protocols"]) && isRec(value["schemas"]);
const clone = (spec: TelarSpecV1): TelarSpecV1 => {
  const copy: unknown = JSON.parse(JSON.stringify(spec));
  if (!isSpec(copy)) throw new Error("awaits upcast proof: the compiled spec is not a spec");
  return copy;
};

const AWAIT_FIELDS = ["awaits", "awaitReason"];
const AWAIT_STATES = new Set(["awaiting", "lead-awaiting"]);
const AWAIT_STEPS = new Set([
  "await",
  "awaited",
  "close-awaiting",
  "architect-awaits",
  "lead-awaits",
  "forwarded-awaits",
  "forwarded-awaited",
  "architect-closes-awaiting",
  "lead-closes-awaiting",
  "forwarded-closed-awaiting",
]);

/**
 * `base` patched back to how escalation and consult were written before they could await: no
 * awaits or awaitReason, no awaiting states or steps, and no upcaster.
 */
function withoutAwaits(base: TelarSpecV1): TelarSpecV1 {
  const spec = clone(base);
  const protocols = rec(rec(spec)["protocols"]);
  const schemas = rec(rec(spec)["schemas"]);
  for (const [name, data] of [
    ["escalation", "escalation-data"],
    ["consult", "consult-data"],
  ] as const) {
    const protocol = rec(protocols[name]);
    delete protocol["upcaster"];
    protocol["states"] = strings(protocol["states"]).filter((s) => !AWAIT_STATES.has(s));
    protocol["steps"] = list(protocol["steps"])
      .filter((s) => !AWAIT_STEPS.has(String(s["name"])))
      .map((s) => ({
        ...s,
        then: list(s["then"] ?? []).filter((t) => !AWAIT_FIELDS.includes(String(t["targetField"]))),
      }));
    const managed = rec(protocol["engineManagedFields"]);
    const fields = rec(rec(schemas[data])["fields"]);
    for (const field of AWAIT_FIELDS) {
      delete managed[field];
      delete fields[field];
    }
  }
  return spec;
}

/** Escalation and consult as they were before awaits, everything else as it is now. */
export function preAwaitsSpec(): TelarSpecV1 {
  return withoutAwaits(currentSpec());
}

/** The current spec with one protocol's upcaster removed: the case it governs stays pinned. */
function withoutUpcaster(protocol: "escalation" | "consult"): TelarSpecV1 {
  const spec = clone(currentSpec());
  delete rec(rec(rec(spec)["protocols"])[protocol])["upcaster"];
  return spec;
}

const QUESTION = {
  id: "q1",
  prompt: "Speed up the slow guide script, or raise its test timeout?",
  options: [
    { label: "Speed up the script", detail: "Shorten what the slow test runs" },
    { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
  ],
  multiSelect: false,
} as const;
const ASK = { _tag: "Ask", questions: [QUESTION] } as const;
const LEAD_ESCALATION = {
  _tag: "LeadEscalation",
  title: "Release decision for the User",
  doneWhen: "The User has decided",
  area: PROJECT,
  question: "Which release should the answer to the consult wait for?",
} as const;
const ANSWER = {
  _tag: "Answer",
  answers: [{ questionId: "q1", choice: ["Speed up the script"] }],
  decisions: [
    {
      decision: "Speed up the script",
      why: "A slow test is shortened, never given a longer limit",
      evidence: [],
    },
  ],
} as const;

type Builder = ReturnType<typeof building>;

/** An outcome in building, written under `origin`: the shape every pinned case here starts from. */
function building(id: string, title: string, origin: TelarSpecV1) {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-12")],
    origin: { kind: "plugin-config", config: cfg, spec: origin },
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
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    );
}

/** The builder asks, the architect owes the consult, and the lead escalates: $c1 asked, $esc talking. */
function consultAndEscalation(builder: Builder) {
  return builder
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c1: bindChild("consult") },
        expect: { states: { $o1: "consulting", $c1: "asked" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "consulting", $esc: "talking", $c1: "asked" } },
      },
    );
}

/**
 * A consult asked and an escalation talking, both written before awaits, then the adoption of
 * `target`. Under it the architect awaits the escalation, the escalation closes, and the consult is
 * owed again and answered, which only works if both cases kept their data and gained awaits.
 */
function pinnedConsultAndEscalation(
  id: string,
  title: string,
  target: TelarSpecV1,
): TelarScenarioV1 {
  return consultAndEscalation(building(id, title, preAwaitsSpec()))
    .adopt(
      { spec: target },
      {
        expect: {
          states: { $o1: "consulting", $esc: "talking", $c1: "asked" },
          data: {
            $c1: { awaits: [], project: PROJECT, asker: "builder", owner: "architect" },
            $esc: { awaits: [], project: PROJECT },
          },
        },
      },
    )
    .answer(
      {
        case: "$c1",
        seat: "$architect",
        payload: {
          _tag: "Await",
          cases: ["$esc"],
          reason: "The answer depends on the User",
          decisions: [],
        },
      },
      {
        expect: {
          states: { $c1: "awaiting", $esc: "talking", $o1: "consulting" },
          data: { $c1: { awaits: ["$esc"] } },
          seatDebts: { $architect: [] },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "The User decided" },
      },
      {
        expect: {
          states: { $esc: "closed", $c1: "asked", $o1: "consulting" },
          data: { $c1: { awaits: [] } },
          seatDebts: { $architect: [{ case: "$c1", shape: "consult-answer" }] },
        },
      },
    )
    .answer(
      { case: "$c1", seat: "$architect", payload: ANSWER },
      { expect: { states: { $c1: "answered", $o1: "building" } } },
    )
    .build();
}

const SET_PRIORITY = { _tag: "SetPriority", project: PROJECT, level: "high" } as const;

/**
 * An escalation that also holds an old untyped decision row, written before decisions were typed
 * and before awaits: its upcaster fills awaits and maps the row like the conversation's does.
 */
function escalationWithOldRow(id: string, title: string, target: TelarSpecV1): TelarScenarioV1 {
  const origin = withoutAwaits(legacySpec());
  return consultAndEscalation(building(id, title, origin))
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$esc",
        seat: "$user",
        payload: {
          _tag: "DecideNonReserved",
          operation: SET_PRIORITY,
          outcome: "approve",
          rationale: "Beta reliability comes first",
        },
      },
      { expect: { states: { $esc: "talking" } } },
    )
    .adopt(
      { spec: target },
      {
        expect: {
          states: { $esc: "talking", $c1: "asked" },
          data: {
            $esc: {
              awaits: [],
              decisions: [
                {
                  role: "user",
                  decisions: [
                    { decision: "approve SetPriority", why: "Beta reliability comes first" },
                  ],
                  operation: SET_PRIORITY,
                  outcome: "approve",
                  class: "decide-as-user",
                },
              ],
            },
            $c1: { awaits: [] },
          },
        },
      },
    )
    .build();
}

const BOTH_ID = "guild/story-12-upcast-moves-a-pre-awaits-consult-and-escalation";
const BOTH_TITLE =
  "Story 12: a consult and an escalation written before awaits adopt the current spec with their upcasters, then await, close and answer under it";
const ROW_ID = "guild/story-12-upcast-moves-an-escalation-with-an-old-decision-row";
const ROW_TITLE =
  "Story 12: an escalation with an old untyped decision row adopts the current spec with its upcaster, awaits filled and the row mapped";

export function buildAwaitsUpcastProofScenarios(): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "620-story-12-upcast-moves-a-pre-awaits-consult-and-escalation.scenario.json",
      scenario: pinnedConsultAndEscalation(BOTH_ID, BOTH_TITLE, currentSpec()),
    },
    {
      fileName: "621-story-12-upcast-moves-an-escalation-with-an-old-decision-row.scenario.json",
      scenario: escalationWithOldRow(ROW_ID, ROW_TITLE, currentSpec()),
    },
    {
      fileName:
        "622-story-12-mutant-no-escalation-upcaster-leaves-the-escalation-pinned.scenario.json",
      scenario: pinnedConsultAndEscalation(
        `${BOTH_ID}-mutant-escalation`,
        `${BOTH_TITLE} (mutant without the escalation upcaster)`,
        withoutUpcaster("escalation"),
      ),
      failsWith: "steps[9] data.$esc:",
    },
    {
      fileName: "623-story-12-mutant-no-consult-upcaster-leaves-the-consult-pinned.scenario.json",
      scenario: pinnedConsultAndEscalation(
        `${BOTH_ID}-mutant-consult`,
        `${BOTH_TITLE} (mutant without the consult upcaster)`,
        withoutUpcaster("consult"),
      ),
      failsWith: "steps[9] data.$c1:",
    },
  ];
}
