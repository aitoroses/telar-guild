import { GO, REDESIGN_REASON } from "./delivery-decisions.ts";
import {
  FINDING,
  FULL_READING_BIND,
  PROOF_ANSWER,
  READING_BIND,
  READY_BREAK_FIXED,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK_STILL_OPEN,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  driveToProving,
  driveToMerging,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";

import {
  AGENT_CHECK,
  NO_FACTS,
  ciGreen,
  githubMerged,
  leadOwes,
  mainGreen,
  noRegression,
  prodSeen,
  refusedAt,
  releasePublished,
} from "./outcome-checks.ts";
import { buildOutcomeCloseCiScenarios } from "./outcome-close-ci-pack.ts";
import {
  driveDesignReopen,
  driveOneReopen,
  driveTwoReopens,
  stopScenarios,
} from "./outcome-close-helpers.ts";

export function buildOutcomeCloseScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "alpha" },
    { id: "beta", measureCommand: ["just", "measure"] },
    { id: "full", overrides: { readers: "full" } },
    { id: "rounds", overrides: { maxReopenRounds: 2 } },
    { id: "judged", productionCheck: AGENT_CHECK },
    { id: "unready", productionReady: false, measureCommand: ["just", "measure"] },
    {
      id: "override-ok",
      measureCommand: ["just", "measure"],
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
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(githubMerged("alpha-svc", "head-12"))
    .worldEvent(mainGreen("alpha-svc", "head-12"))
    .worldEvent(releasePublished("alpha-svc", "head-12"), {
      expect: { states: { $o1: "seen-checking" } },
    })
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
    hiddenCases: readings.filter((r) => r !== own),
  });
  const story14 = driveToProving({
    id: "guild/story-14-blind-readings",
    title:
      "Story 14: with readers full, blind readings and proof admit only case-bound seats and refuse all/scope seats",
    stories: ["story-14"],
    config: cfg,
    project: "full",
  })
    .bindSeat(
      "$ver_scope",
      { binding: "field", role: "verifier", field: "project", value: "full" },
      {
        id: "refuse-ver-bind-field",
        expect: {
          result: { ok: false, code: "BINDING_KIND_MISMATCH" },
          trail: NO_FACTS,
          states: { $o1: "proving" },
        },
      },
    )
    .bindSeat(
      "$ver_proof",
      { binding: "case", role: "verifier", case: "$o1" },
      {
        expect: {
          seatDebts: {
            $ver_proof: [{ case: "$o1", shape: "proof-written" }],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$ver_proof", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-a") },
      {
        bind: FULL_READING_BIND,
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
        id: "refuse-arch-bind-all",
        expect: {
          result: { ok: false, code: "BINDING_KIND_MISMATCH" },
          trail: NO_FACTS,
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
            $ver_proof: [],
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
      { case: "$r_arch", seat: "$architect", payload: READY_SHAPE },
      {
        id: "refuse-reading-arch-answer",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          trail: NO_FACTS,
          states: { $r_arch: "reading-architect" },
        },
      },
    )
    .answer(
      { case: "$r_ver", seat: "$ver_proof", payload: READY_PROOF },
      {
        id: "refuse-reading-ver-answer",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          trail: NO_FACTS,
          states: { $r_ver: "reading-verifier" },
        },
      },
    )
    .message(
      {
        case: "$r_arch",
        seat: "$architect",
        toRole: "lead",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "refuse-reading-arch-send",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          trail: NO_FACTS,
        },
      },
    )
    .message(
      {
        case: "$r_ver",
        seat: "$ver_proof",
        toRole: "lead",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      {
        id: "refuse-reading-ver-send",
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$r_arch", seat: "$arch_r", payload: READY_SHAPE },
      { expect: { states: { $r_arch: "ready" } } },
    )
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: { _tag: "Ready", findings: [], priorResolutions: [] },
      },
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
        payload: { _tag: "Reopen", findings: [], testFindings: [], priorResolutions: [] },
      },
      {
        expect: {
          result: refusedAt("/findings", "too-short"),
          states: { $r_rev: "reading-reviewer" },
        },
      },
    )
    .build();

  const story15 = driveOneReopen(
    driveToReading({
      id: "guild/story-15-second-reopen-goes-to-conversation",
      title:
        "Story 15: one reopen passes, the second hits the default bound of 1 and owes LoopEscalation into conversation",
      stories: ["story-15"],
      config: cfg,
      project: "beta",
      head: "head-r1",
    }),
    "beta-svc",
    "head-r2",
  )
    .answer({ case: "$rl_rev", seat: "$revl", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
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
          question: "Two rounds did not converge on error handling",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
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
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Split follow-up outcome" },
      },
      {
        expect: {
          states: { $o1: "escalation-closed" },
          data: { $o1: { abandonedReason: "Split follow-up outcome" } },
        },
      },
    )
    .build();

  const story15Opened = storyScenario({
    id: scenarioId("guild/story-15-independent-reopen-bounds"),
    title:
      "Story 15: a design reopen still leaves a result reopen, and a second reopen in either loop escalates",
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
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "beta" })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "beta",
    });

  const story15DesignReady = driveDesignReopen(story15Opened, {
    case: "$o1",
    lead: "$lead",
    architect: "$architect",
    prefix: "dr1",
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
      { case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-r1") },
      {
        bind: READING_BIND,
        expect: { states: { $o1: "reading" } },
      },
    );

  const story15AfterResultEsc = driveOneReopen(story15DesignReady, "beta-svc", "head-r2")
    .answer({ case: "$rl_rev", seat: "$revl", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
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
          question: "Two result rounds did not converge after a design reopen",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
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
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Continue in fresh outcome" },
      },
      { expect: { states: { $o1: "escalation-closed" } } },
    );

  const story15IndependentBounds = driveDesignReopen(
    driveDesignReopen(
      story15AfterResultEsc.open(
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
      ),
      { case: "$o2", lead: "$lead", architect: "$architect", prefix: "o2_dr1" },
    ),
    { case: "$o2", lead: "$lead", architect: "$architect", prefix: "o2_dr2", reopen: false },
  )
    .answer(
      {
        case: "$o2",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: REDESIGN_REASON, findings: [FINDING] },
      },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o2: "shaped" },
          debts: { $o2: { lead: leadOwes("Go", "LeadEscalation", "LoopEscalation", "SplitPart") } },
        },
      },
    )
    .answer(
      {
        case: "$o2",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Two design rounds did not converge",
        },
      },
      {
        bind: { $esc2: bindChildOn("$o2", "escalation") },
        expect: { states: { $o2: "escalated", $esc2: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc2",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Reshape order" },
      },
      { expect: { states: { $esc2: "closed", $o2: "escalated" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Reshape order" },
      },
      { expect: { states: { $o2: "escalation-closed" } } },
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
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "merging" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [], head: "head-a" } },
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
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          trail: {
            contains: [
              { kind: "authorization-recorded", case: "$o1", class: "merge", by_role: "lead" },
            ],
          },
        },
      },
    )
    .worldEvent(githubMerged("beta-svc", "head-a"))
    .worldEvent(mainGreen("beta-svc", "head-a"))
    .worldEvent(releasePublished("beta-svc", "head-a"), {
      expect: { states: { $o1: "seen-checking" } },
    })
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
      { case: "$o1", seat: "$builder", payload: { _tag: "Merge", decisions: [] } },
      { expect: { result: { ok: false, code: "WRONG_ROLE" }, states: { $o1: "merging" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      {
        expect: {
          states: { $o1: "merge-requested" },
          trail: {
            contains: [
              { kind: "authorization-recorded", case: "$o1", class: "merge", by_role: "lead" },
            ],
          },
        },
      },
    )
    .worldEvent(githubMerged("beta-svc", "head-granted"))
    .worldEvent(mainGreen("beta-svc", "head-granted"))
    .worldEvent(releasePublished("beta-svc", "head-granted"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .build();

  const story17Aba = driveTwoReopens(
    driveToReading({
      id: "guild/story-17-rounds-a-b-a",
      title:
        "Story 17: with maxReopenRounds 2, rounds a then b then a isolate readings by round and admit merge on round 3",
      stories: ["story-17"],
      config: cfg,
      project: "rounds",
      head: "head-a",
    }),
    "rounds-svc",
    "head-b",
    "head-a",
  )
    .answer({ case: "$rl_rev", seat: "$revl", payload: READY_BREAK_FIXED })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen("rounds-svc", "head-a"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(githubMerged("rounds-svc", "head-a"))
    .worldEvent(mainGreen("rounds-svc", "head-a"))
    .worldEvent(releasePublished("rounds-svc", "head-a"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .build();

  const ci = buildOutcomeCloseCiScenarios(cfg);
  const stop = stopScenarios(cfg);

  return [
    { fileName: "33-story-12-full-happy-path.scenario.json", scenario: story12 },
    {
      fileName: "34-story-14-blind-readings.scenario.json",
      scenario: story14,
    },
    {
      fileName: "34-story-14-no-facts-mutant.scenario.json",
      scenario: ci.story14NoFactsMutant,
      failsWith: "trail.absent[0]: unexpected trail entry matched {}",
    },
    { fileName: "35-story-15-second-reopen-escalation.scenario.json", scenario: story15 },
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
    { fileName: "38-story-18-seen-by-check.scenario.json", scenario: ci.story18Check },
    { fileName: "39-story-18-seen-by-judgment.scenario.json", scenario: ci.story18Judgment },
    { fileName: "40-story-18-seen-retry.scenario.json", scenario: ci.story18Retry },
    { fileName: "41-story-18-seen-abandoned.scenario.json", scenario: ci.story18Abandoned },
    { fileName: "42-story-19-regression-blocks-close.scenario.json", scenario: ci.story19 },
    {
      fileName: "61-story-19-health-bypass-without-measure-command.scenario.json",
      scenario: ci.story19HealthBypass,
    },
    {
      fileName: "86-story-15-open-escalation-blocks-duplicate-and-wakes-on-close.scenario.json",
      scenario: ci.openEscalationBlocksDuplicate,
    },
    {
      fileName: "87-story-17-ci-failed-retry-recovers.scenario.json",
      scenario: ci.ciFailedRetryRecovers,
    },
    {
      fileName: "88-story-17-ci-failed-reopen-and-na-bypass.scenario.json",
      scenario: ci.ciFailedReopenAndNaBypass,
    },
    {
      fileName: "89-story-17-ci-failed-retry-bound-loop-escalation.scenario.json",
      scenario: ci.ciFailedRetryBound,
    },
    {
      fileName: "95-story-18-auto-close-released.scenario.json",
      scenario: ci.autoCloseReleased,
    },
    {
      fileName: "130-story-15-stop-building-end-escalation.scenario.json",
      scenario: stop.endEscalation,
    },
    {
      fileName: "131-story-15-stop-building-grant-extra-reopen.scenario.json",
      scenario: stop.grantExtraReopen,
    },
    {
      fileName: "132-story-15-stop-building-grant-extra-design-reopen.scenario.json",
      scenario: stop.grantExtraDesignReopen,
    },
    {
      fileName: "133-story-15-stop-building-no-new-lead-debt.scenario.json",
      scenario: stop.noNewLeadDebt,
    },
    {
      fileName: "135-story-15-stopped-build-resume-keeps-full-readings.scenario.json",
      scenario: stop.resumeKeepsFullReadings,
    },
    {
      fileName: "134-story-15-stop-building-refused-with-open-escalation.scenario.json",
      scenario: stop.refusedWithOpenEscalation,
    },
  ];
}
