import { GO } from "./delivery-decisions.ts";
import { absent, type TelarScenarioV1 } from "telar/scenario";
import type { TelarSpecV1 } from "telar/spec";
import { SMALL_DESIGN, bindChild, outcomeFixture } from "./outcome-template.ts";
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
const cfg = outcomeFixture([{ id: PROJECT }]);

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

/**
 * `base` patched back to the retired ADR 0108 outcome schema where an outcome can enter `awaiting`
 * via `outcome-build-result`'s `Await` variant (storing `awaits`, `awaitReason`, and `awaitFrom`)
 * and return to `building` via `awaited` once every awaited case ends.
 */
function withLegacyOutcomeAwaiting(base: TelarSpecV1): TelarSpecV1 {
  const spec = clone(base);
  const protocols = rec(rec(spec)["protocols"]);
  const schemas = rec(rec(spec)["schemas"]);
  const outcome = rec(protocols["outcome"]);
  delete outcome["upcaster"];
  const states = outcome["states"];
  if (!Array.isArray(states)) throw new Error("awaits upcast proof: outcome.states not an array");
  states.push("awaiting");
  const managed = rec(outcome["engineManagedFields"]);
  const dataFields = rec(rec(schemas["outcome-data"])["fields"]);
  dataFields["awaits"] = { schema: { kind: "array", item: { kind: "string", brand: "CaseRef" } } };
  dataFields["awaitReason"] = {
    schema: { kind: "string", nonEmpty: true, maxLength: 2000 },
    optional: true,
  };
  dataFields["awaitFrom"] = { schema: { kind: "enum", values: ["building"] } };
  managed["awaits"] = { default: [], allowFromParentEffect: false };
  managed["awaitReason"] = { allowFromParentEffect: false };
  managed["awaitFrom"] = { default: "building", allowFromParentEffect: false };
  const buildResult = rec(schemas["outcome-build-result"]);
  const variants = rec(buildResult["variants"]);
  const builtFields = rec(rec(variants["Built"])["fields"]);
  variants["Await"] = {
    kind: "struct",
    fields: {
      cases: {
        schema: {
          kind: "array",
          item: { kind: "string", brand: "CaseRef" },
          nonEmpty: true,
        },
      },
      reason: { schema: { kind: "string", nonEmpty: true, maxLength: 2000 } },
      decisions: builtFields["decisions"],
    },
  };
  const leadAnswer = rec(schemas["outcome-lead-answer"]);
  const leadVariants = rec(leadAnswer["variants"]);
  leadVariants["CancelAwait"] = {
    kind: "struct",
    fields: {
      reason: { schema: { kind: "string", nonEmpty: true, maxLength: 2000 } },
    },
  };
  rec(outcome["bounds"])["awaits"] = { max: 10, onLimit: "lead" };
  const steps = outcome["steps"];
  if (!Array.isArray(steps)) throw new Error("awaits upcast proof: outcome.steps not an array");
  steps.push(
    {
      name: "await",
      from: "building",
      to: "awaiting",
      bound: { ref: "awaits" },
      needs: [
        {
          kind: "answer",
          roles: ["builder"],
          shape: "outcome-build-result",
          variants: ["Await"],
        },
      ],
      then: [
        { kind: "record-data", mode: "set", targetField: "awaits", value: { $answer: "cases" } },
        {
          kind: "record-data",
          mode: "set",
          targetField: "awaitReason",
          value: { $answer: "reason" },
        },
        {
          kind: "record-data",
          mode: "set",
          targetField: "awaitFrom",
          value: { $literal: "building" },
        },
      ],
    },
    {
      name: "cancel-await",
      from: "awaiting",
      to: "awaiting",
      optional: true,
      bound: { ref: "awaits" },
      needs: [
        {
          kind: "answer",
          roles: ["lead", "user", "chief-of-staff"],
          shape: "outcome-lead-answer",
          variants: ["CancelAwait"],
        },
      ],
      then: [{ kind: "record-data", mode: "set", targetField: "awaits", value: { $literal: [] } }],
    },
    {
      name: "awaited",
      from: "awaiting",
      to: "building",
      needs: [{ kind: "cases-ended", field: "awaits" }],
      then: [{ kind: "record-data", mode: "set", targetField: "awaits", value: { $literal: [] } }],
    },
  );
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
    origin: { kind: "plugin-config", config: cfg(), spec: origin },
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
      { case: "$o1", seat: "$lead", payload: GO },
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

function legacyAwaitingOutcomeSettlesThenAdopts(
  id: string,
  title: string,
  target: TelarSpecV1,
): TelarScenarioV1 {
  return (
    building(id, title, withLegacyOutcomeAwaiting(target))
      .open(
        "$o2",
        {
          protocol: "outcome",
          scope: PROJECT,
          data: {
            project: PROJECT,
            title: "Prerequisite outcome",
            doneWhen: "Lands before $o1 resumes",
            subtraction: "None",
          },
        },
        { expect: { states: { $o2: "designing" } } },
      )
      .answer(
        {
          case: "$o1",
          seat: "$builder",
          payload: {
            _tag: "Await",
            cases: ["$o2"],
            reason: "Waiting on prerequisite outcome",
            decisions: [],
          },
        },
        {
          expect: {
            states: { $o1: "awaiting", $o2: "designing" },
            data: {
              $o1: {
                awaits: ["$o2"],
                awaitReason: "Waiting on prerequisite outcome",
                awaitFrom: "building",
              },
            },
          },
        },
      )
      // First adoption: $o2 is in a shared state and adopts immediately with legacy await fields
      // stripped; $o1 is in the removed awaiting state so telar keeps it pinned on the legacy spec.
      .adopt(
        { spec: target },
        {
          expect: {
            states: { $o1: "awaiting", $o2: "designing" },
            data: {
              $o1: {
                awaits: ["$o2"],
                awaitReason: "Waiting on prerequisite outcome",
                awaitFrom: "building",
              },
              $o2: { awaits: absent, awaitReason: absent, awaitFrom: absent },
            },
          },
        },
      )
      // Ending $o2 under the new spec triggers $o1's pinned legacy awaited step, returning $o1 to building.
      .withdraw(
        {
          case: "$o2",
          seat: "$cos",
          reason: "No longer needed",
        },
        {
          expect: {
            phases: { $o2: "cancelled" },
            states: { $o1: "building" },
            data: { $o1: { awaits: [] } },
          },
        },
      )
      // Next host pass / adopt moves $o1 onto the new spec once back in building, stripping legacy
      // await fields so $o1 can use telar's native wait.
      .adopt(
        { spec: target },
        {
          expect: {
            states: { $o1: "building" },
            data: { $o1: { awaits: absent, awaitReason: absent, awaitFrom: absent } },
          },
        },
      )
      .open(
        "$o3",
        {
          protocol: "outcome",
          scope: PROJECT,
          data: {
            project: PROJECT,
            title: "Follow-up outcome",
            doneWhen: "Lands second",
            subtraction: "None",
          },
        },
        { expect: { states: { $o3: "designing" } } },
      )
      .wait(
        {
          case: "$o1",
          seat: "$builder",
          targets: [{ kind: "case", case: "$o3" }],
          reason: "Now using telar native wait",
        },
        {
          expect: {
            states: { $o1: "building", $o3: "designing" },
            trail: { contains: [{ kind: "case-wait-recorded", case: "$o1" }] },
          },
        },
      )
      .build()
  );
}

const BOTH_ID = "guild/story-12-upcast-moves-a-retired-awaits-consult-and-escalation";
const BOTH_TITLE =
  "Story 12: a consult and an escalation carrying retired awaits adopt the current spec with their upcasters stripping awaits, then wait, close and answer under it";
const ROW_ID = "guild/story-12-upcast-moves-an-escalation-with-an-old-decision-row";
const ROW_TITLE =
  "Story 12: an escalation with an old untyped decision row and retired awaits adopts the current spec with awaits stripped and the row mapped";
const AWAITING_OUTCOME_ID =
  "guild/story-12-upcast-moves-legacy-awaiting-outcome-after-wait-settles";
const AWAITING_OUTCOME_TITLE =
  "Story 12: an outcome in legacy awaiting stays pinned across adoption until its wait settles back to building, then adopts the current spec with retired await fields stripped";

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
    {
      fileName:
        "624-story-12-upcast-moves-legacy-awaiting-outcome-after-wait-settles.scenario.json",
      scenario: legacyAwaitingOutcomeSettlesThenAdopts(
        AWAITING_OUTCOME_ID,
        AWAITING_OUTCOME_TITLE,
        currentSpec(),
      ),
    },
  ];
}
