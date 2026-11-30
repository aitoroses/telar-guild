import assert from "node:assert/strict";
import * as Schema from "effect/Schema";
import type { ScenarioBuilder } from "telar/scenario";
import { defineQuery, type TrailDb } from "../../queries/index.ts";
import {
  FINDING,
  PROOF_REF,
  READING_BIND,
  READY_BREAK,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  SEEN_EVIDENCE,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  driveOutcome,
  driveReadingRound,
  driveToBuilding,
  driveToMerging,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
  type OutcomeSeats,
  type ReadingCases,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";

const STORY_14_EXPECTED_FACT_COUNT = 63;

const story14FactsQuery = defineQuery({
  name: "story-14-facts",
  version: 1,
  row: Schema.Struct({
    seq: Schema.Int,
    case_id: Schema.NullOr(Schema.NonEmptyString),
    kind: Schema.NonEmptyString,
    payload: Schema.NonEmptyString,
  }),
  sql: "SELECT seq, case_id, kind, payload FROM facts ORDER BY seq ASC",
});

const SeatBoundPayload = Schema.Struct({
  seat_id: Schema.NonEmptyString,
  role: Schema.NonEmptyString,
  binding: Schema.Struct({ kind: Schema.NonEmptyString }),
});

const CaseOpenedPayload = Schema.Struct({
  case_id: Schema.NonEmptyString,
  protocol: Schema.NonEmptyString,
  for_role: Schema.optionalKey(Schema.NullOr(Schema.NonEmptyString)),
});

const StepTakenPayload = Schema.Struct({
  to: Schema.NonEmptyString,
});

const decodeSeatBound = Schema.decodeUnknownSync(SeatBoundPayload);
const decodeCaseOpened = Schema.decodeUnknownSync(CaseOpenedPayload);
const decodeStepTaken = Schema.decodeUnknownSync(StepTakenPayload);

function assertStory14RefusalsNoFacts(trail: TrailDb): undefined {
  const facts = story14FactsQuery.run(trail);
  assert.equal(
    facts.length,
    STORY_14_EXPECTED_FACT_COUNT,
    `expected ${STORY_14_EXPECTED_FACT_COUNT} persisted facts in Story 14 trail, got ${facts.length}`,
  );
  assert.equal(
    facts.filter((f) => f.kind === "message-recorded").length,
    0,
    "refused sends must not persist message-recorded facts",
  );
  const ineligibleSeats: { readonly seatId: string; readonly label: string }[] = [];
  let proofCaseId = "";
  let verProofBoundSeq = -1;
  let verReadingCaseId = "";
  let archReadingCaseId = "";
  let archReadingBoundSeq = -1;
  for (const row of facts) {
    if (row.kind === "seat-bound") {
      const seat = decodeSeatBound(JSON.parse(row.payload));
      if (seat.role === "architect" && seat.binding.kind === "all") {
        ineligibleSeats.push({ seatId: seat.seat_id, label: "$arch_all" });
      } else if (seat.role === "verifier" && seat.binding.kind === "scope") {
        ineligibleSeats.push({ seatId: seat.seat_id, label: "$ver_scope" });
      } else if (seat.role === "verifier" && seat.binding.kind === "case" && verProofBoundSeq < 0) {
        verProofBoundSeq = row.seq;
      } else if (seat.role === "architect" && seat.binding.kind === "case") {
        archReadingBoundSeq = row.seq;
      }
    } else if (row.kind === "case-opened") {
      const opened = decodeCaseOpened(JSON.parse(row.payload));
      if (opened.protocol === "proof") proofCaseId = opened.case_id;
      else if (opened.protocol === "reading" && opened.for_role === "verifier") {
        verReadingCaseId = opened.case_id;
      } else if (opened.protocol === "reading" && opened.for_role === "architect") {
        archReadingCaseId = opened.case_id;
      }
    }
  }
  assert.equal(ineligibleSeats.length, 2, "expected both ineligible seats to bind");
  assert.ok(proofCaseId.length > 0 && verProofBoundSeq > 0, "expected $proof and $ver_proof facts");
  assert.ok(verReadingCaseId.length > 0 && archReadingCaseId.length > 0, "expected reading cases");
  for (const { seatId, label } of ineligibleSeats) {
    const refs = facts.filter((f) => f.payload.includes(seatId));
    assert.deepEqual(
      refs.map((f) => f.kind),
      ["seat-bound"],
      `ineligible seat ${label} (${seatId}) must not appear in facts beyond seat-bound`,
    );
  }
  const proofSteps = facts.filter((f) => f.case_id === proofCaseId && f.kind === "step-taken");
  assert.deepEqual(
    proofSteps.map((f) => decodeStepTaken(JSON.parse(f.payload)).to),
    ["written"],
    "expected only Case verifier write on $proof",
  );
  assert.ok(
    (proofSteps[0]?.seq ?? 0) > verProofBoundSeq,
    "$proof step must occur after $ver_proof",
  );
  const verReadingSteps = facts.filter(
    (f) => f.case_id === verReadingCaseId && f.kind === "step-taken",
  );
  assert.deepEqual(
    verReadingSteps.map((f) => decodeStepTaken(JSON.parse(f.payload)).to),
    ["reading-verifier"],
    "refused verifier reading answer must not persist a step beyond initial assign-verifier",
  );
  const archReadingSteps = facts.filter(
    (f) => f.case_id === archReadingCaseId && f.kind === "step-taken",
  );
  assert.deepEqual(
    archReadingSteps.map((f) => decodeStepTaken(JSON.parse(f.payload)).to),
    ["reading-architect", "ready"],
    "expected only initial assign-architect and Case architect Ready on $r_arch",
  );
  assert.ok(
    (archReadingSteps[1]?.seq ?? 0) > archReadingBoundSeq,
    "$r_arch ready step must occur after $arch_r",
  );
  return undefined;
}

const AGENT_CHECK = {
  _tag: "AgentJudgment" as const,
  instructions: "Verify this head is serving requests in production with evidence",
};
const ciGreen = (repo: string, head: string) =>
  ({ kind: "check", check: "ci.green", args: { repo, head }, ok: true }) as const;
const prodSeen = (project: string, head: string) =>
  ({ kind: "check", check: "production.seen", args: { project, head }, ok: true }) as const;
const refusedAt = (path: string, code: string) =>
  ({ ok: false, code: "INVALID_ANSWER_SHAPE", fields: [{ path, code }] }) as const;
const leadOwes = (...variants: string[]) => ({ shape: "outcome-lead-answer", variants });
const noRegression = (repo: string, head: string, ok: boolean) =>
  ({ kind: "check", check: "health.no-regression", args: { repo, head }, ok }) as const;

function driveDesignReopen<C extends Record<string, string>, S extends Record<string, string>>(
  b: ScenarioBuilder<C, S>,
  o: {
    readonly case: keyof C & string;
    readonly lead: keyof S & string;
    readonly builder: keyof S & string;
    readonly prefix: string;
    readonly reopen?: boolean;
  },
): ScenarioBuilder<C, S> {
  return b.withScope(
    o.prefix,
    { cases: { $c: o.case }, seats: { $lead: o.lead, $builder: o.builder } },
    (sub) => {
      const reviewed = sub
        .answer(
          { case: "$c", seat: "$builder", payload: { ...SMALL_DESIGN } },
          {
            bind: { $dr: bindChildOn("$c", "reading", "architect") },
            expect: { states: { $c: "design-review" } },
          },
        )
        .bindSeat("$arch", { binding: "case", role: "architect", case: "$dr" })
        .answer(
          { case: "$dr", seat: "$arch", payload: { _tag: "Reopen", findings: [FINDING] } },
          { expect: { states: { $dr: "reopen", $c: "design-review" } } },
        );
      return o.reopen === false
        ? reviewed
        : reviewed.answer(
            { case: "$c", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
            { expect: { states: { $c: "designing" } } },
          );
    },
  );
}

function driveTwoReopens(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  repo: string,
  head2: string,
  head3: string,
) {
  const afterR1 = b
    .bindSeat("$arch1", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_arch", seat: "$arch1", payload: READY_SHAPE })
    .answer({ case: "$r_ver", seat: "$ver1", payload: READY_PROOF })
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
      { expect: { states: { $o1: "building" } } },
    );
  return driveReadingRound(afterR1, {
    case: "$o1",
    lead: "$lead",
    builder: "$builder",
    prefix: "r2",
    repo,
    head: head2,
    reviewerPayload: REOPEN_BREAK,
    afterReading: "reopen",
    expectReading: true,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(repo, head3) },
      {
        bind: {
          $r3_arch: bindChild("reading", "architect"),
          $r3_ver: bindChild("reading", "verifier"),
          $r3_rev: bindChild("reading", "reviewer"),
        },
        expect: { states: { $o1: "reading" } },
      },
    )
    .bindSeat("$arch3", { binding: "case", role: "architect", case: "$r3_arch" })
    .bindSeat("$ver3", { binding: "case", role: "verifier", case: "$r3_ver" })
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3_rev" })
    .answer({ case: "$r3_arch", seat: "$arch3", payload: READY_SHAPE })
    .answer({ case: "$r3_ver", seat: "$ver3", payload: READY_PROOF });
}

function openSecondOutcome(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  project: string,
  head: string,
  afterMerge: "released" | "seen-checking",
) {
  return driveOutcome(
    b
      .open(
        "$o2",
        {
          protocol: "outcome",
          scope: project,
          data: {
            project,
            title: `Outcome for ${project}`,
            doneWhen: "Merged",
            subtraction: "Drop dead code",
          },
        },
        { expect: { states: { $o2: "designing" } } },
      )
      .bindSeat("$lead2", { binding: "scope", role: "lead", scope: project }),
    {
      case: "$o2",
      lead: "$lead2",
      prefix: "o2",
      project,
      head,
      from: "designing",
      to: "released",
      afterMerge,
    },
  );
}

export function buildOutcomeCloseScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "alpha" },
    { id: "beta" },
    { id: "judged", productionCheck: AGENT_CHECK },
    { id: "unready", productionReady: false },
    {
      id: "override-ok",
      overrides: { allowNoRegressionOverride: true },
    },
  ]);

  const story12 = driveToMerging({
    id: "guild/story-12-full-outcome-happy-path",
    title: "Story 12: full outcome runs from ordered through design, readings, merge, seen, close",
    stories: ["story-12"],
    config: cfg,
    project: "alpha",
    head: "head-12",
  })
    .worldEvent(ciGreen("alpha-svc", "head-12"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      { expect: { states: { $o1: "seen-checking" } } },
    )
    .worldEvent(prodSeen("alpha", "head-12"), {
      expect: {
        states: { $o1: "closing" },
        trail: { contains: [{ kind: "step-taken", case: "$o1", to: "seen" }] },
      },
    })
    .worldEvent(noRegression("alpha-svc", "head-12", true))
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Close", prune: "Deleted legacy fallback path" },
      },
      {
        expect: {
          states: { $o1: "closed" },
          data: { $o1: { prune: "Deleted legacy fallback path" } },
        },
      },
    )
    .build();

  const readings = ["$r_arch", "$r_ver", "$r_rev"] as const;
  const blindView = (own: (typeof readings)[number]) => ({
    visibleCases: [own, "$o1" as const],
    hiddenCases: [...readings.filter((r) => r !== own), "$proof" as const],
  });
  const story14 = driveToBuilding({
    id: "guild/story-14-blind-readings",
    title:
      "Story 14: blind readings and proof admit only case-bound seats and refuse all/scope seats",
    stories: ["story-14"],
    config: cfg,
    project: "beta",
  })
    .bindSeat(
      "$ver_scope",
      { binding: "scope", role: "verifier", scope: "beta" },
      {
        expect: {
          seatDebts: { $ver_scope: [] },
          views: {
            $ver_scope: {
              visibleCases: [],
              hiddenCases: ["$o1", "$proof"],
            },
          },
        },
      },
    )
    .answer(
      { case: "$proof", seat: "$ver_scope", payload: { scenarios: [PROOF_REF] } },
      {
        id: "refuse-proof-answer-scope",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          states: { $proof: "writing" },
        },
      },
    )
    .message(
      {
        case: "$proof",
        seat: "$ver_scope",
        toRole: "lead",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "refuse-proof-send-scope",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          states: { $proof: "writing" },
          trail: { scope: "step", absent: [{ kind: "message-recorded" }] },
        },
      },
    )
    .bindSeat(
      "$ver_proof",
      { binding: "case", role: "verifier", case: "$proof" },
      {
        expect: {
          seatDebts: {
            $ver_scope: [],
            $ver_proof: [{ case: "$proof", shape: "proof-written" }],
          },
        },
      },
    )
    .answer(
      { case: "$proof", seat: "$ver_proof", payload: { scenarios: [PROOF_REF] } },
      { expect: { states: { $proof: "written" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-a") },
      {
        bind: READING_BIND,
        expect: {
          states: {
            $o1: "reading",
            $r_arch: "reading-architect",
            $r_ver: "reading-verifier",
            $r_rev: "reading-reviewer",
          },
          trail: {
            scope: "step",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 3 }],
          },
        },
      },
    )
    .bindSeat(
      "$arch_all",
      { binding: "all", role: "architect" },
      {
        expect: {
          seatDebts: { $arch_all: [], $ver_scope: [] },
          views: {
            $ver_scope: {
              visibleCases: [],
              hiddenCases: ["$o1", "$r_arch", "$r_ver", "$r_rev", "$proof"],
            },
          },
        },
      },
    )
    .bindSeat(
      "$arch_r",
      { binding: "case", role: "architect", case: "$r_arch" },
      {
        expect: {
          views: { $arch_r: blindView("$r_arch") },
          seatDebts: {
            $arch_all: [],
            $arch_r: [{ case: "$r_arch", shape: "shape-reading" }],
          },
        },
      },
    )
    .bindSeat(
      "$ver_r",
      { binding: "case", role: "verifier", case: "$r_ver" },
      {
        expect: {
          views: { $ver_r: blindView("$r_ver") },
          seatDebts: {
            $ver_scope: [],
            $ver_r: [{ case: "$r_ver", shape: "proof-reading" }],
          },
        },
      },
    )
    .bindSeat(
      "$rev_r",
      { binding: "case", role: "reviewer", case: "$r_rev" },
      {
        expect: {
          views: { $rev_r: blindView("$r_rev") },
          seatDebts: {
            $rev_r: [{ case: "$r_rev", shape: "break-reading" }],
          },
        },
      },
    )
    .answer(
      { case: "$r_arch", seat: "$arch_all", payload: READY_SHAPE },
      {
        id: "refuse-reading-arch-answer",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          states: { $r_arch: "reading-architect" },
        },
      },
    )
    .answer(
      { case: "$r_ver", seat: "$ver_scope", payload: READY_PROOF },
      {
        id: "refuse-reading-ver-answer",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          states: { $r_ver: "reading-verifier" },
        },
      },
    )
    .message(
      {
        case: "$r_arch",
        seat: "$arch_all",
        toRole: "lead",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "refuse-reading-arch-send",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          trail: { scope: "step", absent: [{ kind: "message-recorded" }] },
        },
      },
    )
    .message(
      {
        case: "$r_ver",
        seat: "$ver_scope",
        toRole: "lead",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "refuse-reading-ver-send",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          trail: { scope: "step", absent: [{ kind: "message-recorded" }] },
        },
      },
    )
    .answer(
      { case: "$r_arch", seat: "$arch_r", payload: READY_SHAPE },
      { expect: { states: { $r_arch: "ready" } } },
    )
    .answer(
      { case: "$r_rev", seat: "$rev_r", payload: { _tag: "Ready", findings: [] } },
      {
        expect: {
          result: refusedAt("/testFindings", "missing"),
          states: { $r_rev: "reading-reviewer" },
        },
      },
    )
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: { _tag: "Reopen", findings: [], testFindings: [] },
      },
      {
        expect: {
          result: refusedAt("/findings", "too-short"),
          states: { $r_rev: "reading-reviewer" },
        },
      },
    )
    .build();

  const story15 = driveTwoReopens(
    driveToReading({
      id: "guild/story-15-third-reopen-goes-to-conversation",
      title:
        "Story 15: two reopens pass, third hits bound and owes LoopEscalation into conversation",
      stories: ["story-15"],
      config: cfg,
      project: "beta",
      head: "head-r1",
    }),
    "beta-svc",
    "head-r2",
    "head-r3",
  )
    .answer({ case: "$r3_rev", seat: "$rev3", payload: REOPEN_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "reading" },
          debts: {
            $o1: {
              lead: {
                shape: "outcome-lead-answer",
                variants: ["LoopEscalation", "LeadEscalation"],
              },
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Three rounds did not converge on error handling",
        },
      },
      {
        bind: { $esc: bindChild("conversation") },
        expect: { states: { $o1: "escalated", $esc: "talking" } },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Split follow-up outcome" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalation-closed" } } },
    )
    .build();

  const story15Opened = storyScenario({
    id: scenarioId("guild/story-15-independent-reopen-bounds"),
    title:
      "Story 15: two design reopens still leave two result reopens, and third reopen in either loop escalates",
    stories: [storyId("story-15")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "beta",
        data: {
          project: "beta",
          title: "Independent reopen bounds",
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: "beta" })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" });

  const story15DesignReady = driveDesignReopen(
    driveDesignReopen(story15Opened, {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "dr1",
    }),
    { case: "$o1", lead: "$lead", builder: "$builder", prefix: "dr2" },
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: { ...SMALL_DESIGN } },
      {
        bind: { $dr3: bindChild("reading", "architect") },
        expect: { states: { $o1: "design-review" } },
      },
    )
    .bindSeat("$arch_dr3", { binding: "case", role: "architect", case: "$dr3" })
    .answer(
      { case: "$dr3", seat: "$arch_dr3", payload: READY_SHAPE },
      { expect: { states: { $dr3: "ready", $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
      {
        bind: { $proof: bindChild("proof") },
        expect: { states: { $o1: "building", $proof: "writing" } },
      },
    )
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$proof" })
    .answer(
      { case: "$proof", seat: "$ver_proof", payload: { scenarios: [PROOF_REF] } },
      { expect: { states: { $proof: "written" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-r1") },
      { bind: READING_BIND, expect: { states: { $o1: "reading" } } },
    );

  const story15AfterResultEsc = driveTwoReopens(
    story15DesignReady,
    "beta-svc",
    "head-r2",
    "head-r3",
  )
    .answer({ case: "$r3_rev", seat: "$rev3", payload: REOPEN_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "reading" },
          debts: { $o1: { lead: leadOwes("LoopEscalation", "LeadEscalation") } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Three result rounds did not converge after two design reopens",
        },
      },
      {
        bind: { $esc: bindChild("conversation") },
        expect: { states: { $o1: "escalated", $esc: "talking" } },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Continue in fresh outcome" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalation-closed" } } },
    );

  const story15IndependentBounds = driveDesignReopen(
    driveDesignReopen(
      driveDesignReopen(
        story15AfterResultEsc
          .open(
            "$o2",
            {
              protocol: "outcome",
              scope: "beta",
              data: {
                project: "beta",
                title: "Design reopen escalation",
                doneWhen: "Shaped cleanly",
                subtraction: "Drop legacy route",
              },
            },
            { expect: { states: { $o2: "designing" } } },
          )
          .bindSeat("$builder2", { binding: "case", role: "builder", case: "$o2" }),
        { case: "$o2", lead: "$lead", builder: "$builder2", prefix: "o2_dr1" },
      ),
      { case: "$o2", lead: "$lead", builder: "$builder2", prefix: "o2_dr2" },
    ),
    { case: "$o2", lead: "$lead", builder: "$builder2", prefix: "o2_dr3", reopen: false },
  )
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o2: "design-review" },
          debts: { $o2: { lead: leadOwes("LoopEscalation", "LeadEscalation") } },
        },
      },
    )
    .answer(
      {
        case: "$o2",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Three design rounds did not converge",
        },
      },
      {
        bind: { $esc2: bindChildOn("$o2", "conversation") },
        expect: { states: { $o2: "escalated", $esc2: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc2",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Reshape order" },
      },
      { expect: { states: { $esc2: "closed", $o2: "escalation-closed" } } },
    )
    .build();

  const story17Other = driveToMerging({
    id: "guild/story-17-merge-other-head-refused",
    title: "Story 17: merge requires ci.green on the read head and refuses a head key on Merge",
    stories: ["story-17"],
    config: cfg,
    project: "beta",
    head: "head-a",
  })
    .worldEvent(ciGreen("beta-svc", "head-b"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "merging" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", head: "head-a" } },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/head", code: "unknown-field" }],
          },
        },
      },
    )
    .worldEvent(ciGreen("beta-svc", "head-a"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      {
        expect: {
          states: { $o1: "seen-checking" },
          trail: {
            contains: [
              { kind: "authorization-recorded", case: "$o1", class: "merge", by_role: "lead" },
            ],
          },
        },
      },
    )
    .build();

  const story17GrantRefused = driveToMerging({
    id: "guild/story-17-merge-unauthorized-seat-refused",
    title: "Story 17: seat without merge authority is refused while authorized lead succeeds",
    stories: ["story-17"],
    config: cfg,
    project: "beta",
    head: "head-granted",
  })
    .worldEvent(ciGreen("beta-svc", "head-granted"))
    .answer(
      { case: "$o1", seat: "$builder", payload: { _tag: "Merge" } },
      { expect: { result: { ok: false, code: "WRONG_ROLE" }, states: { $o1: "merging" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      {
        expect: {
          states: { $o1: "seen-checking" },
          trail: {
            contains: [
              { kind: "authorization-recorded", case: "$o1", class: "merge", by_role: "lead" },
            ],
          },
        },
      },
    )
    .build();

  const story17Aba = driveTwoReopens(
    driveToReading({
      id: "guild/story-17-rounds-a-b-a",
      title:
        "Story 17: rounds a then b then a isolate readings by round and admit merge on round 3",
      stories: ["story-17"],
      config: cfg,
      project: "beta",
      head: "head-a",
    }),
    "beta-svc",
    "head-b",
    "head-a",
  )
    .answer({ case: "$r3_rev", seat: "$rev3", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept" } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen("beta-svc", "head-a"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      { expect: { states: { $o1: "seen-checking" } } },
    )
    .build();

  const story18Check = openSecondOutcome(
    driveToMerging({
      id: "guild/story-18-seen-by-check",
      title:
        "Story 18: endpoint project reaches seen via world event; unready project ends at released",
      stories: ["story-18"],
      config: cfg,
      project: "beta",
      head: "head-18c",
    })
      .worldEvent(ciGreen("beta-svc", "head-18c"))
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
        {
          expect: {
            states: { $o1: "seen-checking" },
            debts: { $o1: { lead: leadOwes("LeadEscalation") } },
          },
        },
      )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "EndAtReleased", reason: "Skip seen check" },
        },
        {
          expect: {
            result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
            states: { $o1: "seen-checking" },
          },
        },
      )
      .worldEvent(prodSeen("beta", "head-18c"), {
        expect: {
          states: { $o1: "closing" },
          trail: { contains: [{ kind: "step-taken", case: "$o1", to: "seen" }] },
        },
      }),
    "unready",
    "head-u1",
    "released",
  )
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: { _tag: "EndAtReleased", reason: "Project not production ready yet" },
      },
      { expect: { states: { $o2: "closing" } } },
    )
    .build();

  const story18Judgment = driveToMerging({
    id: "guild/story-18-seen-by-judgment",
    title: "Story 18: AgentJudgment-only project requires evidence on seen judgment to reach seen",
    stories: ["story-18"],
    config: cfg,
    project: "judged",
    head: "head-18j",
  })
    .worldEvent(ciGreen("judged-svc", "head-18j"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      { bind: { $s1: bindChild("seen") }, expect: { states: { $o1: "seen-judging" } } },
    )
    .bindSeat("$s1_cheap", cheapSeat("$s1"))
    .answer(
      { case: "$s1", seat: "$s1_cheap", payload: judgeAnswer("yes") },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/evidence", code: "missing" }],
          },
        },
      },
    )
    .answer(
      { case: "$s1", seat: "$s1_cheap", payload: judgeAnswer("yes", [SEEN_EVIDENCE]) },
      {
        expect: {
          states: { $s1: "settled-yes", $o1: "closing" },
          trail: { contains: [{ kind: "step-taken", case: "$o1", to: "seen" }] },
        },
      },
    )
    .build();

  const story18Retry = driveToMerging({
    id: "guild/story-18-seen-retry",
    title:
      "Story 18: seen settles no into seen-waiting, RetrySeen opens second seen that settles yes",
    stories: ["story-18"],
    config: cfg,
    project: "judged",
    head: "head-18r",
  })
    .worldEvent(ciGreen("judged-svc", "head-18r"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      { bind: { $s1: bindChild("seen") }, expect: { states: { $o1: "seen-judging" } } },
    )
    .bindSeat("$s1_cheap", cheapSeat("$s1"))
    .answer(
      { case: "$s1", seat: "$s1_cheap", payload: judgeAnswer("no", [SEEN_EVIDENCE]) },
      { expect: { states: { $s1: "settled-no", $o1: "seen-waiting" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetrySeen" } },
      { bind: { $s2: bindChild("seen") }, expect: { states: { $o1: "seen-judging" } } },
    )
    .bindSeat("$s2_cheap", cheapSeat("$s2"))
    .answer(
      { case: "$s2", seat: "$s2_cheap", payload: judgeAnswer("yes", [SEEN_EVIDENCE]) },
      {
        expect: {
          states: { $s2: "settled-yes", $o1: "closing" },
          trail: { contains: [{ kind: "step-taken", case: "$o1", to: "seen" }] },
        },
      },
    )
    .build();

  const story18Abandoned = driveToMerging({
    id: "guild/story-18-seen-abandoned",
    title: "Story 18: after seen settles no, EndAtReleased reaches closing with no further seen",
    stories: ["story-18"],
    config: cfg,
    project: "judged",
    head: "head-18a",
  })
    .worldEvent(ciGreen("judged-svc", "head-18a"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      { bind: { $s1: bindChild("seen") }, expect: { states: { $o1: "seen-judging" } } },
    )
    .bindSeat("$s1_cheap", cheapSeat("$s1"))
    .answer(
      { case: "$s1", seat: "$s1_cheap", payload: judgeAnswer("no", [SEEN_EVIDENCE]) },
      { expect: { states: { $s1: "settled-no", $o1: "seen-waiting" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "EndAtReleased", reason: "Rollout paused by ops" },
      },
      {
        expect: {
          states: { $o1: "closing" },
          data: { $o1: { endAtReleasedReason: "Rollout paused by ops" } },
          trail: { absent: [{ kind: "case-opened", protocol: "seen" }] },
        },
      },
    )
    .build();

  const story19 = openSecondOutcome(
    driveToMerging({
      id: "guild/story-19-regression-blocks-close",
      title:
        "Story 19: regression blocks close; lead override refused without class and accepted with class",
      stories: ["story-19"],
      config: cfg,
      project: "beta",
      head: "head-19a",
    })
      .worldEvent(ciGreen("beta-svc", "head-19a"))
      .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge" } })
      .worldEvent(prodSeen("beta", "head-19a"))
      .worldEvent(noRegression("beta-svc", "head-19a", false))
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Removed dead route" } },
        { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "closing" } } },
      )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: {
            _tag: "CloseDespiteRegression",
            measure: "latency",
            reason: "Acceptable during migration",
          },
        },
        {
          expect: { result: { ok: false, code: "UNAUTHORIZED_CLASS" }, states: { $o1: "closing" } },
        },
      )
      .bindSeat("$user", { binding: "all", role: "user" })
      .answer(
        {
          case: "$o1",
          seat: "$user",
          payload: { _tag: "CloseDespiteRegression", measure: "latency", reason: "User accepts" },
        },
        {
          expect: {
            states: { $o1: "closed" },
            trail: {
              contains: [{ kind: "authorization-recorded", case: "$o1", class: "decide-as-user" }],
            },
          },
        },
      ),
    "override-ok",
    "head-19b",
    "seen-checking",
  )
    .worldEvent(prodSeen("override-ok", "head-19b"))
    .worldEvent(noRegression("override-ok-svc", "head-19b", false))
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: {
          _tag: "CloseDespiteRegression",
          measure: "latency",
          reason: "Accepted for this rollout",
        },
      },
      {
        expect: {
          states: { $o2: "closed" },
          trail: {
            contains: [
              {
                kind: "authorization-recorded",
                case: "$o2",
                class: "accept-regression",
                by_role: "lead",
              },
            ],
          },
        },
      },
    )
    .build();

  return [
    { fileName: "33-story-12-full-happy-path.scenario.json", scenario: story12 },
    {
      fileName: "34-story-14-blind-readings.scenario.json",
      scenario: story14,
      queryProofs: [{ name: "story-14-refusals-no-facts", assert: assertStory14RefusalsNoFacts }],
    },
    { fileName: "35-story-15-third-reopen-escalation.scenario.json", scenario: story15 },
    {
      fileName: "58-story-15-independent-reopen-bounds.scenario.json",
      scenario: story15IndependentBounds,
    },
    { fileName: "36-story-17-merge-other-head-refused.scenario.json", scenario: story17Other },
    {
      fileName: "60-story-17-merge-unauthorized-seat-refused.scenario.json",
      scenario: story17GrantRefused,
    },
    { fileName: "37-story-17-rounds-a-b-a.scenario.json", scenario: story17Aba },
    { fileName: "38-story-18-seen-by-check.scenario.json", scenario: story18Check },
    { fileName: "39-story-18-seen-by-judgment.scenario.json", scenario: story18Judgment },
    { fileName: "40-story-18-seen-retry.scenario.json", scenario: story18Retry },
    { fileName: "41-story-18-seen-abandoned.scenario.json", scenario: story18Abandoned },
    { fileName: "42-story-19-regression-blocks-close.scenario.json", scenario: story19 },
  ];
}
