import { absent, type TelarScenarioV1 } from "telar/scenario";
import type { TelarSpecV1 } from "telar/spec";
import { SMALL_DESIGN, bindChild, outcomeConfig } from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { currentSpec, legacySpec } from "./upcast-proof-pack.ts";

// Proves open cases written under the retired per-shape Await schema (carrying awaits/awaitReason)
// adopt the current spec cleanly via escalationUpcaster and consultUpcaster stripping those fields,
// then use telar's native wait, close, and answer without pinning. Mutants without the upcaster
// must fail because the case stays pinned on the retired awaits field.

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
const isSpec = (value: unknown): value is TelarSpecV1 =>
  isRec(value) && isRec(value["protocols"]) && isRec(value["schemas"]);
const clone = (spec: TelarSpecV1): TelarSpecV1 => {
  const copy: unknown = JSON.parse(JSON.stringify(spec));
  if (!isSpec(copy)) throw new Error("awaits upcast proof: the compiled spec is not a spec");
  return copy;
};

/** `base` patched back to the retired ADR 0105 schema where escalation and consult stored `awaits`. */
function withRetiredAwaits(base: TelarSpecV1): TelarSpecV1 {
  const spec = clone(base);
  const protocols = rec(rec(spec)["protocols"]);
  const schemas = rec(rec(spec)["schemas"]);
  for (const [name, data] of [
    ["escalation", "escalation-data"],
    ["consult", "consult-data"],
  ] as const) {
    const protocol = rec(protocols[name]);
    delete protocol["upcaster"];
    const managed = rec(protocol["engineManagedFields"]);
    const fields = rec(rec(schemas[data])["fields"]);
    fields["awaits"] = { schema: { kind: "array", item: { kind: "string", brand: "CaseRef" } } };
    managed["awaits"] = { default: [], allowFromParentEffect: false };
  }
  return spec;
}

/** Escalation and consult carrying retired `awaits`, everything else as it is now. */
export function preAwaitsSpec(): TelarSpecV1 {
  return withRetiredAwaits(currentSpec());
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
            $c1: { awaits: absent, project: PROJECT, asker: "builder", owner: "architect" },
            $esc: { awaits: absent, project: PROJECT },
          },
        },
      },
    )
    .wait(
      {
        case: "$c1",
        seat: "$architect",
        targets: [{ kind: "case", case: "$esc" }],
        reason: "The answer depends on the User",
      },
      {
        expect: {
          states: { $c1: "asked", $esc: "talking", $o1: "consulting" },
          trail: { contains: [{ kind: "case-wait-recorded", case: "$c1" }] },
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
          trail: { contains: [{ kind: "case-wait-cleared", case: "$c1" }] },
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

function escalationWithOldRow(id: string, title: string, target: TelarSpecV1): TelarScenarioV1 {
  const origin = withRetiredAwaits(legacySpec());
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
              awaits: absent,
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
            $c1: { awaits: absent },
          },
        },
      },
    )
    .build();
}

const BOTH_ID = "guild/story-12-upcast-moves-a-retired-awaits-consult-and-escalation";
const BOTH_TITLE =
  "Story 12: a consult and an escalation carrying retired awaits adopt the current spec with their upcasters stripping awaits, then wait, close and answer under it";
const ROW_ID = "guild/story-12-upcast-moves-an-escalation-with-an-old-decision-row";
const ROW_TITLE =
  "Story 12: an escalation with an old untyped decision row and retired awaits adopts the current spec with awaits stripped and the row mapped";

export function buildAwaitsUpcastProofScenarios(): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "620-story-12-upcast-moves-a-retired-awaits-consult-and-escalation.scenario.json",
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
