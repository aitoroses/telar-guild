import {
  FINDING,
  READY_BREAK,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  SEEN_EVIDENCE,
  bindChild,
  buildResult,
  cheapSeat,
  driveOutcome,
  driveReadingRound,
  driveToMerging,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
  type OutcomeSeats,
  type ReadingCases,
} from "./outcome-template.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";
import type { StoryScenarioBuilder } from "./types.ts";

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

function driveTwoReopens(
  b: StoryScenarioBuilder<ReadingCases, OutcomeSeats>,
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
  b: StoryScenarioBuilder<ReadingCases, OutcomeSeats>,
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
        { states: { $o2: "designing" } },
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
    { id: "alpha", overrides: { requireDesignReview: true } },
    { id: "beta", overrides: { requireDesignReview: false } },
    { id: "judged", productionCheck: AGENT_CHECK, overrides: { requireDesignReview: false } },
    { id: "unready", productionReady: false, overrides: { requireDesignReview: false } },
    {
      id: "override-ok",
      overrides: { requireDesignReview: false, allowNoRegressionOverride: true },
    },
  ]);

  const story12 = driveToMerging({
    id: "guild/story-12-full-outcome-happy-path",
    title: "Story 12: full outcome runs from ordered through design, readings, merge, seen, close",
    stories: ["story-12"],
    config: cfg,
    project: "alpha",
    designReview: true,
    head: "head-12",
  })
    .worldEvent(ciGreen("alpha-svc", "head-12"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge" } },
      { expect: { states: { $o1: "seen-checking" } } },
    )
    .worldEvent(prodSeen("alpha", "head-12"), {
      states: { $o1: "closing" },
      trail: { contains: [{ kind: "step-taken", case: "$o1", to: "seen" }] },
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
  const story14 = driveToReading({
    id: "guild/story-14-blind-readings",
    title: "Story 14: blind readings admit only case-bound readers and refuse all/scope seats",
    stories: ["story-14"],
    config: cfg,
    project: "beta",
    designReview: false,
  })
    .bindSeat("$arch_all", { binding: "all", role: "architect" }, { seatDebts: { $arch_all: [] } })
    .bindSeat(
      "$ver_scope",
      { binding: "scope", role: "verifier", scope: "beta" },
      {
        seatDebts: { $ver_scope: [] },
        views: {
          $ver_scope: {
            visibleCases: [],
            hiddenCases: ["$o1", "$r_arch", "$r_ver", "$r_rev", "$proof"],
          },
        },
      },
    )
    .bindSeat(
      "$arch_r",
      { binding: "case", role: "architect", case: "$r_arch" },
      {
        views: { $arch_r: blindView("$r_arch") },
        seatDebts: {
          $arch_all: [],
          $arch_r: [{ case: "$r_arch", shape: "shape-reading" }],
        },
      },
    )
    .bindSeat(
      "$ver_r",
      { binding: "case", role: "verifier", case: "$r_ver" },
      {
        views: { $ver_r: blindView("$r_ver") },
        seatDebts: {
          $ver_scope: [],
          $ver_r: [{ case: "$r_ver", shape: "proof-reading" }],
        },
      },
    )
    .bindSeat(
      "$rev_r",
      { binding: "case", role: "reviewer", case: "$r_rev" },
      {
        views: { $rev_r: blindView("$r_rev") },
        seatDebts: {
          $rev_r: [{ case: "$r_rev", shape: "break-reading" }],
        },
      },
    )
    .answer(
      { case: "$r_arch", seat: "$arch_all", payload: READY_SHAPE },
      {
        expect: {
          result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
          states: { $r_arch: "reading-architect" },
        },
      },
    )
    .answer(
      { case: "$r_ver", seat: "$ver_scope", payload: READY_PROOF },
      {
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
        result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
        trail: { scope: "step", absent: [{ kind: "message-recorded" }] },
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
        result: { ok: false, code: "SEAT_NOT_ELIGIBLE" },
        trail: { scope: "step", absent: [{ kind: "message-recorded" }] },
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
      designReview: false,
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

  const story17Other = driveToMerging({
    id: "guild/story-17-merge-other-head-refused",
    title: "Story 17: merge requires ci.green on the read head and refuses a head key on Merge",
    stories: ["story-17"],
    config: cfg,
    project: "beta",
    designReview: false,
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

  const story17Aba = driveTwoReopens(
    driveToReading({
      id: "guild/story-17-rounds-a-b-a",
      title:
        "Story 17: rounds a then b then a isolate readings by round and admit merge on round 3",
      stories: ["story-17"],
      config: cfg,
      project: "beta",
      designReview: false,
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
      designReview: false,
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
        states: { $o1: "closing" },
        trail: { contains: [{ kind: "step-taken", case: "$o1", to: "seen" }] },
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
    designReview: false,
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
    designReview: false,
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
    designReview: false,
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
      designReview: false,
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
    { fileName: "34-story-14-blind-readings.scenario.json", scenario: story14 },
    { fileName: "35-story-15-third-reopen-escalation.scenario.json", scenario: story15 },
    { fileName: "36-story-17-merge-other-head-refused.scenario.json", scenario: story17Other },
    { fileName: "37-story-17-rounds-a-b-a.scenario.json", scenario: story17Aba },
    { fileName: "38-story-18-seen-by-check.scenario.json", scenario: story18Check },
    { fileName: "39-story-18-seen-by-judgment.scenario.json", scenario: story18Judgment },
    { fileName: "40-story-18-seen-retry.scenario.json", scenario: story18Retry },
    { fileName: "41-story-18-seen-abandoned.scenario.json", scenario: story18Abandoned },
    { fileName: "42-story-19-regression-blocks-close.scenario.json", scenario: story19 },
  ];
}
