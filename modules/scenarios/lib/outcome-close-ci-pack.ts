import { GO } from "./delivery-decisions.ts";
import type { TelarScenarioV1 } from "telar/scenario";
import {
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
import { driveOneReopen, openSecondOutcome } from "./outcome-close-helpers.ts";
import {
  FINDING,
  READY_BREAK,
  READY_BREAK_FIXED,
  REOPEN_BREAK_STILL_OPEN,
  SEEN_EVIDENCE,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  driveReadingRound,
  driveToBuilding,
  driveToMerging,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";

export function buildOutcomeCloseCiScenarios(
  cfg: Parameters<typeof driveToBuilding>[0]["config"],
): Readonly<
  Record<
    | "story18Check"
    | "story18Judgment"
    | "story18Retry"
    | "story18Abandoned"
    | "story19"
    | "story19HealthBypass"
    | "story14NoFactsMutant"
    | "openEscalationBlocksDuplicate"
    | "ciFailedRetryRecovers"
    | "ciFailedReopenAndNaBypass"
    | "ciFailedRetryBound"
    | "autoCloseReleased",
    TelarScenarioV1
  >
> {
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
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .answer(
        {
          case: "$o1",
          seat: "$cos",
          payload: {
            _tag: "CloseDespiteRegression",
            measure: "latency",
            reason: "Chief of staff accepts",
          },
        },
        {
          expect: {
            states: { $o1: "closed" },
            trail: {
              contains: [
                {
                  kind: "authorization-recorded",
                  case: "$o1",
                  class: "decide-as-user",
                  by_role: "chief-of-staff",
                },
              ],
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
    .worldEvent({
      kind: "check",
      check: "result.diff",
      args: { repo: "alpha-svc", head: "head-ci-fixed" },
      ok: true,
    })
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
    .answer({ case: "$o2", seat: "$lead2", payload: GO })
    .answer(
      { case: "$o2", seat: "$builder2", payload: buildResult("no-ci-svc", "head-noci") },
      {
        bind: { $r_noci: bindChildOn("$o2", "reading", "reviewer") },
      },
    )
    .worldEvent({
      kind: "check",
      check: "result.diff",
      args: { repo: "no-ci-svc", head: "head-noci" },
      ok: true,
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

  return {
    story18Check,
    story18Judgment,
    story18Retry,
    story18Abandoned,
    story19,
    story19HealthBypass,
    story14NoFactsMutant,
    openEscalationBlocksDuplicate,
    ciFailedRetryRecovers,
    ciFailedReopenAndNaBypass,
    ciFailedRetryBound,
    autoCloseReleased,
  };
}
