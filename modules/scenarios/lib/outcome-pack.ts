import { storyScenario } from "./builder.ts";
import {
  LARGE_DESIGN,
  PROOF_REF,
  SMALL_DESIGN,
  buildResult,
  driveToBuilding,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";
import { scenarioId, storyId } from "./types.ts";

export function buildOutcomeScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "alpha", overrides: { requireDesignReview: true } },
    { id: "beta", overrides: { requireDesignReview: false } },
  ]);

  const story13 = driveToBuilding({
    id: "guild/story-13-proof-before-result",
    title: "Story 13: verifier writes proof from the order before builder can submit a result",
    stories: ["story-13"],
    config: cfg,
    project: "beta",
    designReview: false,
  })
    .bindSeat(
      "$ver_proof",
      { binding: "case", role: "verifier", case: "$proof" },
      {
        views: {
          $ver_proof: {
            visibleCases: ["$proof", "$o1"],
            caseData: { $proof: { project: "beta", subtraction: "Remove superseded code path" } },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-1") },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "building" } } },
    )
    .answer(
      { case: "$proof", seat: "$ver_proof", payload: { scenarios: [PROOF_REF] } },
      { expect: { states: { $proof: "written" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-1") },
      { expect: { states: { $o1: "reading" } } },
    )
    .build();

  const story16 = driveToReading({
    id: "guild/story-16-large-design-one-review",
    title: "Story 16: large design settles one into architect review, large result settles one",
    stories: ["story-16"],
    config: cfg,
    project: "alpha",
    design: LARGE_DESIGN,
    designReview: true,
    resultLines: 1400,
  }).build();

  const story22 = storyScenario({
    id: scenarioId("guild/story-22-order-and-design-require-subtraction"),
    title: "Story 22: outcome requires subtraction at open and Design requires removes",
    stories: [storyId("story-22")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .openUnbound(
      {
        protocol: "outcome",
        scope: "beta",
        data: { project: "beta", title: "No sub", doneWhen: "Done" },
      },
      { result: { ok: false, code: "INVALID_CASE_DATA" } },
    )
    .openUnbound(
      {
        protocol: "outcome",
        scope: "beta",
        data: {
          project: "beta",
          title: "Long sub",
          doneWhen: "Done",
          subtraction: "x".repeat(2001),
        },
      },
      { result: { ok: false, code: "INVALID_CASE_DATA" } },
    )
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "beta",
        data: {
          project: "beta",
          title: "Prune old adapter",
          doneWhen: "Checks green",
          subtraction: "Delete legacy adapter and dead shim",
        },
      },
      { states: { $o1: "designing" } },
    )
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: { summary: SMALL_DESIGN.summary, plan: SMALL_DESIGN.plan, estimatedLines: 240 },
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/removes", code: "missing" }],
          },
          states: { $o1: "designing" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: { ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .build();

  const codeRefs =
    "crates/telar-core/tests/common/mod.rs:12 calls MemoryTrailStore::new, added in #116 at ef5726c.";
  const engineeringFinding = {
    title: "MemoryTrailStore::new skips replay",
    detail: `${codeRefs} ${"The store opens without replaying the trail. ".repeat(80)}`.trim(),
    evidence: [],
  };
  const engineeringText = driveToReading({
    id: "guild/story-9-engineering-text-cites-code",
    title: "Story 9: a reading cites code refs freely while a User Brief still refuses a bare id",
    stories: ["story-9"],
    config: cfg,
    project: "beta",
    designReview: false,
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: { _tag: "Reopen", findings: [engineeringFinding], testFindings: [] },
      },
      { expect: { result: { ok: true }, states: { $r_rev: "reopen" } } },
    )
    .open("$c1", {
      protocol: "conversation",
      data: { kind: "subject", title: "Pilot", doneWhen: "Done", area: "beta", notes: [] },
    })
    .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          brief: { ...TRACER_VALID_BRIEF, context: "The reading reopened at ef5726c." },
          operation: { _tag: "AcceptScope", project: "beta", scopeId: "v2" },
        },
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [
              {
                path: "/brief/context",
                code: "validator:telar.std/prose/1",
                fix: 'put "ef5726c" in evidence as a typed ref { kind, id, title } and name it by its title',
              },
            ],
          },
          states: { $c1: "talking" },
        },
      },
    )
    .build();

  return [
    { fileName: "30-story-13-proof-before-result.scenario.json", scenario: story13 },
    { fileName: "31-story-16-large-design-one-review.scenario.json", scenario: story16 },
    { fileName: "32-story-22-subtraction-required.scenario.json", scenario: story22 },
    { fileName: "57-story-9-engineering-text-cites-code.scenario.json", scenario: engineeringText },
  ];
}
