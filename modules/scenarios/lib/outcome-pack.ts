import { absent } from "telar/scenario";
import {
  LARGE_DESIGN,
  PROOF_ANSWER,
  PROOF_CHECK,
  READY_BREAK,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  FINDING,
  FIXED,
  READY_BREAK_FIXED,
  SMALL_DESIGN,
  bindChild,
  buildResult,
  driveToBuilding,
  driveToFullReading,
  driveToProving,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import { NO_REAL_START_CHECK } from "../../protocols/index.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";

const check = (name: string, args: Readonly<Record<string, string>>) =>
  ({ kind: "check", check: name, args, ok: true }) as const;

export function buildOutcomeScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "alpha" },
    { id: "beta" },
    { id: "full", overrides: { readers: "full" } },
  ]);

  const submissionGuide = {
    $builder: {
      guides: {
        $o1: [
          "Check Go, doneWhen, approvalTerms and each part of priorFindings due by Built. Cite command, revisions and expected vs actual in decisions. Keep limits. Fix gaps or Ask. At a stop, use CannotBuild.",
        ],
      },
    },
  };
  const story13 = driveToProving({
    id: "guild/story-13-proof-before-result",
    title:
      "Story 13: with readers full, the verifier writes proof on the outcome from the order before the builder can submit a result",
    stories: ["story-13"],
    config: cfg,
    project: "full",
  })
    .bindSeat(
      "$ver_proof",
      { binding: "case", role: "verifier", case: "$o1" },
      {
        expect: {
          views: {
            $ver_proof: {
              caseData: {
                $o1: { project: "full", subtraction: "Remove superseded code path", head: absent },
              },
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-1") },
      { expect: { result: { ok: false }, states: { $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$ver_proof", payload: PROOF_ANSWER },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { proofChecks: [PROOF_CHECK], priorFindings: [] } },
          views: submissionGuide,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-1") },
      {
        bind: { $r_ver: bindChild("reading", "verifier") },
        expect: {
          states: { $o1: "reading" },
          data: { $r_ver: { proofChecks: [PROOF_CHECK], priorFindings: [] } },
        },
      },
    )
    .build();

  const secondRound = driveToFullReading({
    id: "guild/story-21-second-round-reading-carries-proof-and-prior-findings",
    title:
      "Story 21: after a Reopen, the next reviewer reading carries the prior findings, invariants and proof checks, and records priorResolutions",
    stories: ["story-21"],
    config: cfg,
    project: "full",
  })
    .bindSeat("$arch_r", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver_r", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_arch", seat: "$arch_r", payload: READY_SHAPE })
    .answer({ case: "$r_ver", seat: "$ver_r", payload: READY_PROOF })
    .answer({ case: "$r_rev", seat: "$rev_r", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { priorFindings: [FINDING] } },
          views: submissionGuide,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-2") },
      {
        bind: { $r2: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading" },
          data: {
            $r2: {
              priorFindings: [FINDING],
              invariants: [...SMALL_DESIGN.invariants],
              proofChecks: [PROOF_CHECK],
            },
          },
        },
      },
    )
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer(
      { case: "$r2", seat: "$rev2", payload: { ...READY_BREAK, priorResolutions: [] } },
      {
        expect: {
          states: { $o1: "reading", $r2: "reading-reviewer" },
          trail: { contains: [{ kind: "step-taken", case: "$r2", to: "reading-reviewer" }] },
        },
      },
    )
    .answer(
      {
        case: "$r2",
        seat: "$rev2",
        payload: { ...READY_BREAK, priorResolutions: [{ ...FIXED, status: "still-open" }] },
      },
      {
        expect: {
          states: { $o1: "reading", $r2: "reading-reviewer" },
          trail: { contains: [{ kind: "step-taken", case: "$r2", step: "ready-unresolved" }] },
        },
      },
    )
    .answer(
      { case: "$r2", seat: "$rev2", payload: READY_BREAK_FIXED },
      { expect: { states: { $r2: "ready" }, data: { $r2: { priorResolutions: [FIXED] } } } },
    )
    .build();

  const defaultOneReviewer = driveToBuilding({
    id: "guild/story-21-default-one-reviewer",
    title:
      "Story 21: by default the architect designs, the lead says Go, and a shape-changing result gets no proof and one reviewer reading",
    stories: ["story-21"],
    config: cfg,
    project: "beta",
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-default") },
      {
        bind: { $review: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading", $review: "reading-reviewer" },
          trail: {
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 1 }],
          },
        },
      },
    )
    .bindSeat("$reviewer", { binding: "case", role: "reviewer", case: "$review" })
    .answer({ case: "$review", seat: "$reviewer", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();

  const reviewerOnly = driveToBuilding({
    id: "guild/story-21-reviewer-only",
    title:
      "Story 21: with readers full, a same-shape design opens no proof and gets only the reviewer reading",
    stories: ["story-21"],
    config: cfg,
    project: "full",
    design: {
      ...SMALL_DESIGN,
      summary: "Remove an unused private helper. Keep the same inputs, outputs and state.",
      removes: "Unused private helper",
      plan: [{ title: "Delete the unused helper", estLines: 20 }],
      estimatedLines: 20,
      changeKind: "same-shape",
    },
  })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: buildResult("full-svc", "head-no-shape", 20),
      },
      {
        bind: { $review: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading", $review: "reading-reviewer" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 1 }],
          },
        },
      },
    )
    .bindSeat("$reviewer", { binding: "case", role: "reviewer", case: "$review" })
    .answer({ case: "$review", seat: "$reviewer", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();

  const story16 = driveToReading({
    id: "guild/story-16-large-design-one-review",
    title: "Story 16: a large design settles one and is shaped, a large result settles one",
    stories: ["story-16"],
    config: cfg,
    project: "alpha",
    design: LARGE_DESIGN,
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
      { expect: { result: { ok: false, code: "INVALID_CASE_DATA" } } },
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
      { expect: { result: { ok: false, code: "INVALID_CASE_DATA" } } },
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
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "beta",
    })
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          decisions: [],
          summary: SMALL_DESIGN.summary,
          plan: SMALL_DESIGN.plan,
          estimatedLines: SMALL_DESIGN.estimatedLines,
          sizeReference: SMALL_DESIGN.sizeReference,
          changeKind: SMALL_DESIGN.changeKind,
          invariants: SMALL_DESIGN.invariants,
          outOfScope: SMALL_DESIGN.outOfScope,
        },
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
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .build();

  const codeRefs =
    "crates/telar-core/tests/common/mod.rs:12 calls MemoryTrailStore::new, added in #116 at ef5726c.";
  const engineeringFinding = {
    kind: "regression",
    basis: "Replay on opening the store",
    impact: "The restored state is stale",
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
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: {
          _tag: "Reopen",
          findings: [engineeringFinding],
          testFindings: [],
          priorResolutions: [],
        },
      },
      { expect: { result: { ok: true }, states: { $r_rev: "reopen" } } },
    )
    .open("$c1", {
      protocol: "conversation",
      data: { kind: "subject", title: "Pilot", doneWhen: "Done", area: "beta", notes: [] },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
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

  const metBy = { kind: "pull-request", id: "beta-svc#41", title: "Typed dispatch already merged" };
  const alreadyMet = driveToReading({
    id: "guild/story-12-already-met-result",
    title:
      "Story 12: a reopened build answers already met on main and closes through readings without a merge",
    stories: ["story-12"],
    config: cfg,
    project: "beta",
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_rev", seat: "$rev_r", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: { _tag: "AlreadyMet", repo: "beta-svc", head: "head-main", metBy },
      },
      {
        bind: { $m_rev: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading" },
          data: { $m_rev: { resultKind: "already-met" } },
          views: {
            $lead: {
              caseData: {
                $o1: {
                  head: "head-main",
                  prodChangedLines: 0,
                  totalChangedLines: 0,
                  realStartCheck: NO_REAL_START_CHECK,
                  metBy,
                },
              },
            },
          },
        },
      },
    )
    .bindSeat("$rev_m", { binding: "case", role: "reviewer", case: "$m_rev" })
    .answer({ case: "$m_rev", seat: "$rev_m", payload: READY_BREAK_FIXED })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      {
        expect: {
          states: { $o1: "seen-checking" },
          seatDebts: { $lead: [] },
        },
      },
    )
    .worldEvent(check("production.seen", { project: "beta", head: "head-main" }))
    .worldEvent(check("health.no-regression", { repo: "beta-svc", head: "head-main" }))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Nothing new to prune" } },
      { expect: { states: { $o1: "closed" } } },
    )
    .build();

  return [
    { fileName: "30-story-13-proof-before-result.scenario.json", scenario: story13 },
    { fileName: "48-story-21-default-one-reviewer.scenario.json", scenario: defaultOneReviewer },
    { fileName: "48-story-21-reviewer-only.scenario.json", scenario: reviewerOnly },
    { fileName: "31-story-16-large-design-one-review.scenario.json", scenario: story16 },
    { fileName: "32-story-22-subtraction-required.scenario.json", scenario: story22 },
    { fileName: "57-story-9-engineering-text-cites-code.scenario.json", scenario: engineeringText },
    { fileName: "61-story-12-already-met-result.scenario.json", scenario: alreadyMet },
    {
      fileName: "109-story-21-second-round-carries-proof-checks.scenario.json",
      scenario: secondRound,
    },
  ];
}
