import type { ScenarioBuilder } from "telar/scenario";
import {
  FINDING,
  FULL_READING_BIND,
  PROOF_ANSWER,
  READING_BIND,
  READY_BREAK,
  READY_BREAK_FIXED,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  SEEN_EVIDENCE,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  driveOutcome,
  driveReadingRound,
  driveToBuilding,
  driveToProving,
  driveToMerging,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
  prodSizeOk,
  type OutcomeSeats,
  type ReadingCases,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";

/** A refused act records nothing: no fact at all in that step (Story 14). */
const NO_FACTS = { scope: "step", absent: [{}] } as const;

const AGENT_CHECK = {
  _tag: "AgentJudgment" as const,
  instructions: "Verify this head is serving requests in production with evidence",
};
const ciGreen = (repo: string, head: string, ok = true, after = "") =>
  ({ kind: "check", check: "ci.green", args: { repo, head, after, at: "head" }, ok }) as const;
const mainGreen = (repo: string, head: string, after = "") =>
  ({
    kind: "check",
    check: "ci.green",
    args: { repo, head, after, at: "merge-commit" },
    ok: true,
  }) as const;
const githubMerged = (repo: string, head: string) =>
  ({ kind: "check", check: "github.merged", args: { repo, head }, ok: true }) as const;
const releasePublished = (repo: string, head: string, attempt = "") =>
  ({ kind: "check", check: "release.published", args: { repo, head, attempt }, ok: true }) as const;
const prodSeen = (project: string, head: string) =>
  ({ kind: "check", check: "production.seen", args: { project, head }, ok: true }) as const;
const refusedAt = (path: string, code: string) =>
  ({ ok: false, code: "INVALID_ANSWER_SHAPE", fields: [{ path, code }] }) as const;
const leadOwes = (...variants: string[]) => ({
  shape: "outcome-lead-answer",
  variants: [...variants],
});
const noRegression = (repo: string, head: string, ok: boolean) =>
  ({ kind: "check", check: "health.no-regression", args: { repo, head }, ok }) as const;

function driveDesignReopen<C extends Record<string, string>, S extends Record<string, string>>(
  b: ScenarioBuilder<C, S>,
  o: {
    readonly case: keyof C & string;
    readonly lead: keyof S & string;
    readonly architect: keyof S & string;
    readonly prefix: string;
    readonly reopen?: boolean;
  },
): ScenarioBuilder<C, S> {
  return b.withScope(
    o.prefix,
    { cases: { $c: o.case }, seats: { $lead: o.lead, $architect: o.architect } },
    (sub) => {
      const shaped = sub.answer(
        { case: "$c", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
        { expect: { states: { $c: "shaped" } } },
      );
      return o.reopen === false
        ? shaped
        : shaped.answer(
            {
              case: "$c",
              seat: "$lead",
              payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
            },
            { expect: { states: { $c: "designing" } } },
          );
    },
  );
}

function reopenFirstRound(b: ScenarioBuilder<ReadingCases, OutcomeSeats>) {
  return b
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    );
}

function readLastRound(b: ScenarioBuilder<ReadingCases, OutcomeSeats>, repo: string, head: string) {
  return b
    .answer({ case: "$o1", seat: "$builder", payload: buildResult(repo, head) })
    .worldEvent(prodSizeOk(repo, head), {
      bind: { $rl_rev: bindChild("reading", "reviewer") },
      expect: { states: { $o1: "reading" } },
    })
    .bindSeat("$revl", { binding: "case", role: "reviewer", case: "$rl_rev" });
}

function driveOneReopen(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  repo: string,
  head2: string,
) {
  return readLastRound(reopenFirstRound(b), repo, head2);
}

function driveTwoReopens(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  repo: string,
  head2: string,
  head3: string,
) {
  const afterR2 = driveReadingRound(reopenFirstRound(b), {
    case: "$o1",
    lead: "$lead",
    builder: "$builder",
    prefix: "r2",
    repo,
    head: head2,
    reviewerPayload: REOPEN_BREAK_STILL_OPEN,
    afterReading: "reopen",
    expectReading: true,
  });
  return readLastRound(afterR2, repo, head3);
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
      .bindSeat("$lead2", { binding: "field", role: "lead", field: "project", value: project }),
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

const STOP_QUESTION = "The builder's workspace is gone and the result cannot be built";
const stopPayload = (question: string) => ({ _tag: "Stop", question }) as const;
const closeRequest = (reason: string) => ({ _tag: "CloseRequest", reason }) as const;
const GRANT_EXTRA_REOPEN = { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" };
const BUILDING_DEBTS = {
  builder: { shape: "outcome-build-result", variants: ["AlreadyMet", "Ask", "Built"] },
};
const STOPPED = { states: { $o1: "escalated" }, data: { $o1: { escalatedFrom: "building" } } };

function stopScenarios(cfg: Parameters<typeof driveToBuilding>[0]["config"]) {
  // Binding the chief of staff is the last step in building, so it checks the debts there: the
  // builder owes its result, and the lead owes nothing, because Stop is an optional step.
  const toBuilding = (id: string, title: string) =>
    driveToBuilding({ id, title, stories: ["story-15"], config: cfg, project: "alpha" }).bindSeat(
      "$cos",
      { binding: "all", role: "chief-of-staff" },
      {
        expect: {
          states: { $o1: "building" },
          debts: { $o1: BUILDING_DEBTS },
          seatDebts: { $lead: [] },
        },
      },
    );

  const endEscalation = toBuilding(
    "guild/stop-building-end-escalation",
    "Story 15: the lead stops an outcome in building, and the chief of staff's EndEscalation closes it with no head, sizing or reading",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: closeRequest("The work cannot finish") },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "The work cannot finish" },
      },
      {
        expect: {
          states: { $o1: "escalation-closed" },
          data: { $o1: { abandonedReason: "The work cannot finish" } },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 0 }],
            absent: [{ kind: "step-taken", case: "$o1", to: "result-sizing" }],
          },
        },
      },
    )
    .build();

  const grantExtraReopen = toBuilding(
    "guild/stop-building-grant-extra-reopen",
    "Story 15: GrantExtraReopen resumes a stopped build once, a second Stop then EndEscalation closes it, and a second grant is refused",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc", seat: "$cos", payload: closeRequest("Resume the build") })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_REOPEN },
      {
        expect: {
          states: { $o1: "building" },
          debts: { $o1: BUILDING_DEBTS },
          seatDebts: { $lead: [] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: stopPayload("The resumed build cannot finish either"),
      },
      { bind: { $esc2: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc2", seat: "$cos", payload: closeRequest("Stop here") })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_REOPEN },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "escalated" },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: { _tag: "EndEscalation", reason: "Stop here" } },
      {
        expect: {
          states: { $o1: "escalation-closed" },
          data: { $o1: { abandonedReason: "Stop here" } },
        },
      },
    )
    .build();

  const grantExtraDesignReopen = toBuilding(
    "guild/stop-building-grant-extra-design-reopen",
    "Story 15: GrantExtraDesignReopen answers a lead's Stop from building and returns the outcome to designing",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload("The design's premise no longer holds") },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc", seat: "$cos", payload: closeRequest("Redesign it") })
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraDesignReopen", findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .build();

  const noNewLeadDebt = toBuilding(
    "guild/stop-building-no-new-lead-debt",
    "Story 15: an outcome in building with no Stop leaves the lead owing nothing",
  ).build();

  const refusedWithOpenEscalation = toBuilding(
    "guild/stop-building-refused-with-open-escalation",
    "Story 15: Stop is refused while an escalation the lead raised from consulting is still open",
  )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Ask",
          questions: [
            {
              id: "q1",
              prompt: "Keep the old route or drop it?",
              options: [
                { label: "Keep it", detail: "Leave the old route in place" },
                { label: "Drop it", detail: "Remove the old route" },
              ],
              multiSelect: false,
            },
          ],
        },
      },
      { bind: { $c1: bindChild("consult") }, expect: { states: { $o1: "consulting" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Old route",
          doneWhen: "Chief of staff decides",
          area: "alpha",
          question: "Is the old route still in use?",
        },
      },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $esc: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$architect",
        payload: {
          _tag: "Answer",
          answers: [{ questionId: "q1", choice: ["Drop it"], text: "Nothing calls it" }],
          decisions: [],
        },
      },
      { expect: { states: { $o1: "building", $esc: "talking" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "building" },
          trail: NO_FACTS,
        },
      },
    )
    .build();

  const resumeKeepsFullReadings = driveToProving({
    id: "guild/story-15-stopped-build-resume-keeps-full-readings",
    title:
      "Story 15: on a proven outcome, GrantExtraReopen with recheck reviewer resumes a stopped build without narrowing its readings, so the first result opens all three",
    stories: ["story-15"],
    config: cfg,
    project: "full",
  })
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$ver_proof", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building" } } },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc", seat: "$cos", payload: closeRequest("Resume the build") })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_REOPEN },
      { expect: { states: { $o1: "building" }, data: { $o1: { readingScope: "full" } } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-resumed") })
    .worldEvent(prodSizeOk("full-svc", "head-resumed"), {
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
    })
    .build();

  return {
    resumeKeepsFullReadings,
    endEscalation,
    grantExtraReopen,
    grantExtraDesignReopen,
    noNewLeadDebt,
    refusedWithOpenEscalation,
  };
}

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
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-a") })
    .worldEvent(prodSizeOk("full-svc", "head-a"), {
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
    })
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
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("beta-svc", "head-r1") })
    .worldEvent(prodSizeOk("beta-svc", "head-r1"), {
      bind: READING_BIND,
      expect: { states: { $o1: "reading" } },
    });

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
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o2: "shaped" },
          debts: { $o2: { lead: leadOwes("Go", "LeadEscalation", "LoopEscalation") } },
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
      .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
      .worldEvent(githubMerged("beta-svc", "head-18c"))
      .worldEvent(mainGreen("beta-svc", "head-18c"))
      .worldEvent(releasePublished("beta-svc", "head-18c"), {
        expect: {
          states: { $o1: "seen-checking" },
          seatDebts: { $lead: [] },
        },
      })
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "EndAtReleased", decisions: [], reason: "Skip seen check" },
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
        payload: {
          _tag: "EndAtReleased",
          decisions: [],
          reason: "Project not production ready yet",
        },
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
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
    .worldEvent(githubMerged("judged-svc", "head-18j"))
    .worldEvent(mainGreen("judged-svc", "head-18j"))
    .worldEvent(releasePublished("judged-svc", "head-18j"), {
      bind: { $s1: bindChild("seen") },
      expect: { states: { $o1: "seen-judging" } },
    })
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
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
    .worldEvent(githubMerged("judged-svc", "head-18r"))
    .worldEvent(mainGreen("judged-svc", "head-18r"))
    .worldEvent(releasePublished("judged-svc", "head-18r"), {
      bind: { $s1: bindChild("seen") },
      expect: { states: { $o1: "seen-judging" } },
    })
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
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
    .worldEvent(githubMerged("judged-svc", "head-18a"))
    .worldEvent(mainGreen("judged-svc", "head-18a"))
    .worldEvent(releasePublished("judged-svc", "head-18a"), {
      bind: { $s1: bindChild("seen") },
      expect: { states: { $o1: "seen-judging" } },
    })
    .bindSeat("$s1_cheap", cheapSeat("$s1"))
    .answer(
      { case: "$s1", seat: "$s1_cheap", payload: judgeAnswer("no", [SEEN_EVIDENCE]) },
      { expect: { states: { $s1: "settled-no", $o1: "seen-waiting" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "EndAtReleased", decisions: [], reason: "Rollout paused by ops" },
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
      .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
      .worldEvent(githubMerged("beta-svc", "head-19a"))
      .worldEvent(mainGreen("beta-svc", "head-19a"))
      .worldEvent(releasePublished("beta-svc", "head-19a"))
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

  const story19HealthBypass = openSecondOutcome(
    driveToMerging({
      id: "guild/story-19-health-bypass-without-measure-command",
      title:
        "Story 19: repo without measureCommand closes without health.no-regression; repo with measureCommand still requires it",
      stories: ["story-19"],
      config: cfg,
      project: "alpha",
      head: "head-19-bypass",
    })
      .worldEvent(ciGreen("alpha-svc", "head-19-bypass"))
      .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
      .worldEvent(githubMerged("alpha-svc", "head-19-bypass"))
      .worldEvent(mainGreen("alpha-svc", "head-19-bypass"))
      .worldEvent(releasePublished("alpha-svc", "head-19-bypass"))
      .worldEvent(prodSeen("alpha", "head-19-bypass"), { expect: { states: { $o1: "closing" } } })
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "Close", prune: "No measureCommand configured on alpha-svc" },
        },
        { expect: { states: { $o1: "closed" } } },
      ),
    "beta",
    "head-19-measured",
    "seen-checking",
  )
    .worldEvent(prodSeen("beta", "head-19-measured"), { expect: { states: { $o2: "closing" } } })
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: { _tag: "Close", prune: "Attempt close before health observation" },
      },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o2: "closing" } } },
    )
    .worldEvent(noRegression("beta-svc", "head-19-measured", true))
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: { _tag: "Close", prune: "Closed after health.no-regression passed" },
      },
      { expect: { states: { $o2: "closed" } } },
    )
    .build();

  const story14NoFactsMutant = driveToBuilding({
    id: "guild/story-14-no-facts-mutant",
    title: "Story 14 mutant: the no-facts expectation on a step that records a fact must fail",
    stories: ["story-14"],
    config: cfg,
    project: "beta",
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" }, { expect: { trail: NO_FACTS } })
    .build();

  const openEscalationBlocksDuplicate = driveOneReopen(
    driveToReading({
      id: "guild/story-15-open-escalation-blocks-duplicate-and-wakes-on-close",
      title:
        "Story 15: an open escalation clears lead debts, blocks duplicate LeadEscalation and LoopEscalation, and wakes lead on CloseRequest",
      stories: ["story-15"],
      config: cfg,
      project: "beta",
      head: "head-esc-r1",
    }),
    "beta-svc",
    "head-esc-r2",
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
          _tag: "LeadEscalation",
          title: "Clarify boundary",
          doneWhen: "Chief of staff clarifies",
          area: "beta",
          question: "Should we rescope before closing?",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "reading", $esc: "talking" },
          seatDebts: { $lead: [] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Duplicate escalation",
          doneWhen: "Never opened",
          area: "beta",
          question: "Duplicate?",
        },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "reading", $esc: "talking" },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Cannot open duplicate loop escalation while escalation is open",
        },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "reading", $esc: "talking" },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Escalate the loop to close this outcome" },
      },
      {
        expect: {
          states: { $esc: "closed", $o1: "reading" },
          debts: { $o1: { lead: leadOwes("LoopEscalation", "LeadEscalation") } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Closing outcome after reopen limit" },
      },
      {
        bind: { $esc2: bindChild("escalation") },
        expect: { states: { $o1: "escalated", $esc2: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc2",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Closed cleanly" },
      },
      { expect: { states: { $esc2: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Closed cleanly" },
      },
      { expect: { states: { $o1: "escalation-closed" } } },
    )
    .build();

  const ciRecoveryCfg = outcomeConfig([
    { id: "alpha" },
    { id: "no-ci", ci: { _tag: "NotApplicable", reason: "manual repo without ci" } },
  ]);

  const ciFailedRetryRecovers = driveToMerging({
    id: "guild/story-17-ci-failed-retry-recovers",
    title:
      "Story 17: ci.green false moves merging to ci-failed, wakes lead, RetryCi returns to merging, and green rerun merges cleanly",
    stories: ["story-17"],
    config: ciRecoveryCfg,
    project: "alpha",
    head: "head-ci-retry",
  })
    .worldEvent(ciGreen("alpha-svc", "head-ci-retry", false), {
      expect: {
        states: { $o1: "ci-failed" },
        world: { awaitedChecks: [] },
        debts: { $o1: { lead: leadOwes("RetryCi", "Reopen", "LeadEscalation") } },
        seatDebts: { $lead: [{ case: "$o1", shape: "outcome-lead-answer" }] },
        trail: {
          scope: "step",
          contains: [{ kind: "step-taken", case: "$o1", from: "merging", to: "ci-failed" }],
        },
      },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-12-02 14:00" } },
      {
        expect: {
          result: refusedAt("/after", "validator:telar.std/iso-utc/1"),
          states: { $o1: "ci-failed" },
          data: { $o1: { ciAfter: "" } },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-02-30T00:00:00Z" } },
      {
        expect: {
          result: refusedAt("/after", "validator:telar.std/iso-utc/1"),
          states: { $o1: "ci-failed" },
          data: { $o1: { ciAfter: "" } },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:05:00Z" } },
      {
        expect: {
          states: { $o1: "merging" },
          data: { $o1: { ciAfter: "2026-01-01T00:05:00Z" } },
          world: {
            awaitedChecks: [
              {
                check: "ci.green",
                args: {
                  repo: "alpha-svc",
                  head: "head-ci-retry",
                  after: "2026-01-01T00:05:00Z",
                  at: "head",
                },
              },
            ],
          },
        },
      },
    )
    .worldEvent(ciGreen("alpha-svc", "head-ci-retry", true, "2026-01-01T00:05:00Z"), {
      expect: {
        states: { $o1: "merging" },
        world: { awaitedChecks: [] },
        debts: { $o1: { lead: leadOwes("Merge", "Reopen", "LeadEscalation") } },
      },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(githubMerged("alpha-svc", "head-ci-retry"))
    .worldEvent(mainGreen("alpha-svc", "head-ci-retry", "2026-01-01T00:05:00Z"))
    .worldEvent(releasePublished("alpha-svc", "head-ci-retry"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .build();

  const ciFailedReopenAndNaBypass = driveReadingRound(
    driveToMerging({
      id: "guild/story-17-ci-failed-reopen-and-na-bypass",
      title:
        "Story 17: ci.green failure transitions merging to ci-failed, Reopen returns to building, and ciNotApplicableRepos never enters ci-failed",
      stories: ["story-17"],
      config: ciRecoveryCfg,
      project: "alpha",
      head: "head-ci-bad",
    })
      .worldEvent(ciGreen("alpha-svc", "head-ci-bad", false), {
        expect: {
          states: { $o1: "ci-failed" },
          world: { awaitedChecks: [] },
          debts: { $o1: { lead: leadOwes("RetryCi", "Reopen", "LeadEscalation") } },
          seatDebts: { $lead: [{ case: "$o1", shape: "outcome-lead-answer" }] },
        },
      })
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:05:00Z" } },
        {
          expect: {
            states: { $o1: "merging" },
            data: { $o1: { ciAfter: "2026-01-01T00:05:00Z" } },
          },
        },
      )
      .worldEvent(ciGreen("alpha-svc", "head-ci-bad", false, "2026-01-01T00:05:00Z"), {
        expect: { states: { $o1: "ci-failed" } },
      })
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
        },
        { expect: { states: { $o1: "building" } } },
      ),
    {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "ci_fix",
      repo: "alpha-svc",
      head: "head-ci-fixed",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
    },
  )
    .worldEvent(ciGreen("alpha-svc", "head-ci-fixed", true, ""), {
      expect: { states: { $o1: "merging" }, data: { $o1: { ciAfter: "" } } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(githubMerged("alpha-svc", "head-ci-fixed"))
    .worldEvent(mainGreen("alpha-svc", "head-ci-fixed"))
    .worldEvent(releasePublished("alpha-svc", "head-ci-fixed"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: "no-ci",
        data: {
          project: "no-ci",
          title: "Repo without CI",
          doneWhen: "Merged without awaiting ci.green",
          subtraction: "Remove unused script",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .bindSeat("$lead2", { binding: "field", role: "lead", field: "project", value: "no-ci" })
    .bindSeat("$arch2", { binding: "field", role: "architect", field: "project", value: "no-ci" })
    .bindSeat("$builder2", { binding: "case", role: "builder", case: "$o2" })
    .answer({ case: "$o2", seat: "$arch2", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o2", seat: "$lead2", payload: { _tag: "Go", decisions: [] } })
    .answer({ case: "$o2", seat: "$builder2", payload: buildResult("no-ci-svc", "head-noci") })
    .worldEvent(prodSizeOk("no-ci-svc", "head-noci"), {
      bind: { $r_noci: bindChildOn("$o2", "reading", "reviewer") },
    })
    .bindSeat("$rev_noci", { binding: "case", role: "reviewer", case: "$r_noci" })
    .answer({ case: "$r_noci", seat: "$rev_noci", payload: READY_BREAK })
    .answer(
      { case: "$o2", seat: "$lead2", payload: { _tag: "Accept", decisions: [] } },
      {
        expect: {
          states: { $o2: "merging" },
          world: {
            awaitedChecks: [
              { check: "production.seen", args: { project: "alpha", head: "head-ci-fixed" } },
            ],
          },
        },
      },
    )
    .worldEvent(ciGreen("no-ci-svc", "head-noci", false), {
      expect: { states: { $o2: "merging" } },
    })
    .answer(
      { case: "$o2", seat: "$lead2", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o2: "merge-requested" } } },
    )
    .build();

  const ciFailedRetryBound = driveToMerging({
    id: "guild/story-17-ci-failed-retry-bound-loop-escalation",
    title:
      "Story 17: exhausting the RetryCi bound of 3 unlocks LoopEscalation and respects noOpenEscalation in ci-failed",
    stories: ["story-17"],
    config: cfg,
    project: "beta",
    head: "head-flake",
  })
    .worldEvent(ciGreen("beta-svc", "head-flake", false), {
      expect: {
        states: { $o1: "ci-failed" },
        debts: { $o1: { lead: leadOwes("RetryCi", "Reopen", "LeadEscalation") } },
      },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-12-02 14:00" } },
      {
        expect: {
          result: refusedAt("/after", "validator:telar.std/iso-utc/1"),
          states: { $o1: "ci-failed" },
          data: { $o1: { ciAfter: "" } },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-02-30T00:00:00Z" } },
      {
        expect: {
          result: refusedAt("/after", "validator:telar.std/iso-utc/1"),
          states: { $o1: "ci-failed" },
          data: { $o1: { ciAfter: "" } },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:05:00Z" } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen("beta-svc", "head-flake", false, "2026-01-01T00:05:00Z"), {
      expect: { states: { $o1: "ci-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:10:00Z" } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen("beta-svc", "head-flake", false, "2026-01-01T00:10:00Z"), {
      expect: { states: { $o1: "ci-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:15:00Z" } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen("beta-svc", "head-flake", false, "2026-01-01T00:15:00Z"), {
      expect: {
        states: { $o1: "ci-failed" },
      },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:20:00Z" } },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "ci-failed" },
          debts: { $o1: { lead: leadOwes("Reopen", "LoopEscalation", "LeadEscalation") } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "CI infra unstable",
          doneWhen: "Chief of staff advises",
          area: "beta",
          question: "Should we escalate and close while CI runners recover?",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "ci-failed", $esc: "talking" },
          seatDebts: { $lead: [] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Blocked while escalation is open" },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "ci-failed", $esc: "talking" },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Escalate the retry loop to close cleanly" },
      },
      {
        expect: {
          states: { $esc: "closed", $o1: "ci-failed" },
          debts: { $o1: { lead: leadOwes("Reopen", "LoopEscalation", "LeadEscalation") } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Three CI reruns timed out on the same head" },
      },
      {
        bind: { $esc2: bindChild("escalation") },
        expect: { states: { $o1: "escalated", $esc2: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc2",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Closed pending CI runner fix" },
      },
      { expect: { states: { $esc2: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Closed pending CI runner fix" },
      },
      { expect: { states: { $o1: "escalation-closed" } } },
    )
    .build();

  const autoCloseCfg = outcomeConfig([
    { id: "health-na", productionReady: false },
    { id: "measured-unready", productionReady: false, measureCommand: ["just", "measure"] },
  ]);

  const autoCloseReleased = openSecondOutcome(
    driveToMerging({
      id: "guild/story-18-auto-close-released",
      title:
        "Story 18: health-N/A repo with seenBy none auto-closes released -> closed; measured repo stays in released for EndAtReleased -> Close",
      stories: ["story-18", "story-19"],
      config: autoCloseCfg,
      project: "health-na",
      head: "head-auto-1",
    })
      .worldEvent(ciGreen("health-na-svc", "head-auto-1"))
      .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
      .worldEvent(githubMerged("health-na-svc", "head-auto-1"))
      .worldEvent(mainGreen("health-na-svc", "head-auto-1"), {
        expect: { states: { $o1: "release-waiting" } },
      })
      .worldEvent(releasePublished("health-na-svc", "head-auto-1"), {
        expect: {
          states: { $o1: "closed" },
          data: {
            $o1: {
              endAtReleasedReason: "auto-closed: seenBy=none and no health measure configured",
              prune: "none",
            },
          },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "release-waiting", to: "released" },
              { kind: "step-taken", case: "$o1", from: "released", to: "closed" },
            ],
          },
        },
      })
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "EndAtReleased", decisions: [], reason: "Already auto-closed" },
        },
        { expect: { result: { ok: false, code: "CASE_NOT_OPEN" }, states: { $o1: "closed" } } },
      ),
    "measured-unready",
    "head-auto-2",
    "released",
  )
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: {
          _tag: "EndAtReleased",
          decisions: [],
          reason: "Repo has measureCommand so close manually",
        },
      },
      { expect: { states: { $o2: "closing" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: { _tag: "Close", prune: "Blocked before health check" },
      },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o2: "closing" } } },
    )
    .worldEvent(noRegression("measured-unready-svc", "head-auto-2", true))
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: { _tag: "Close", prune: "Measured without regression" },
      },
      { expect: { states: { $o2: "closed" } } },
    )
    .build();

  const stop = stopScenarios(cfg);

  return [
    { fileName: "33-story-12-full-happy-path.scenario.json", scenario: story12 },
    {
      fileName: "34-story-14-blind-readings.scenario.json",
      scenario: story14,
    },
    {
      fileName: "34-story-14-no-facts-mutant.scenario.json",
      scenario: story14NoFactsMutant,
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
    { fileName: "38-story-18-seen-by-check.scenario.json", scenario: story18Check },
    { fileName: "39-story-18-seen-by-judgment.scenario.json", scenario: story18Judgment },
    { fileName: "40-story-18-seen-retry.scenario.json", scenario: story18Retry },
    { fileName: "41-story-18-seen-abandoned.scenario.json", scenario: story18Abandoned },
    { fileName: "42-story-19-regression-blocks-close.scenario.json", scenario: story19 },
    {
      fileName: "61-story-19-health-bypass-without-measure-command.scenario.json",
      scenario: story19HealthBypass,
    },
    {
      fileName: "86-story-15-open-escalation-blocks-duplicate-and-wakes-on-close.scenario.json",
      scenario: openEscalationBlocksDuplicate,
    },
    {
      fileName: "87-story-17-ci-failed-retry-recovers.scenario.json",
      scenario: ciFailedRetryRecovers,
    },
    {
      fileName: "88-story-17-ci-failed-reopen-and-na-bypass.scenario.json",
      scenario: ciFailedReopenAndNaBypass,
    },
    {
      fileName: "89-story-17-ci-failed-retry-bound-loop-escalation.scenario.json",
      scenario: ciFailedRetryBound,
    },
    {
      fileName: "95-story-18-auto-close-released.scenario.json",
      scenario: autoCloseReleased,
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
