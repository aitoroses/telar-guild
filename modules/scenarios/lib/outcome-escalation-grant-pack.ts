import type { TelarScenarioV1 } from "telar/scenario";
import {
  FINDING,
  READY_BREAK_FIXED,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  driveReadingRound,
  driveToFullReading,
  driveToMerging,
  driveToShaped,
  prodSizeOk,
} from "./outcome-template.ts";

import {
  NO_FACTS,
  ciGreen,
  escalationDebt,
  githubMerged,
  mainGreen,
  noRegression,
  prodSeen,
  refusedAt,
  releasePublished,
} from "./outcome-checks.ts";

export function buildOutcomeEscalationGrantScenarios(
  cfg: Parameters<typeof driveToFullReading>[0]["config"],
): Readonly<
  Record<
    | "grantExtraReopenComplete"
    | "grantExtraDesignReopen"
    | "grantExtraCiRetryComplete"
    | "mergingConflictRecovery"
    | "mergedHeadNeverEscalated",
    TelarScenarioV1
  >
> {
  const waiverFinding = {
    title: "Minor edge case deferred",
    detail: "Null header fallback can be hardened in follow-up outcome",
    evidence: [],
  } as const;
  const grantExtraReopen = driveToFullReading({
    id: "guild/story-15-escalation-grant-extra-reopen-and-one-shot",
    title:
      "Story 15: GrantExtraReopen returns escalated to building with selective readingScope, hides itself after one use, and allows recovery to closed",
    stories: ["story-15", "story-21"],
    config: cfg,
    project: "full",
    head: "head-er1",
  })
    .bindSeat("$arch1", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_arch", seat: "$arch1", payload: READY_SHAPE })
    .answer({ case: "$r_ver", seat: "$ver1", payload: READY_PROOF })
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-er2") })
    .worldEvent(prodSizeOk("full-svc", "head-er2"), {
      bind: { $r2_rev: bindChild("reading", "reviewer") },
      expect: { states: { $o1: "reading" } },
    })
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2_rev" })
    .answer({ case: "$r2_rev", seat: "$rev2", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "reading" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Need one extra fix round" },
      },
      {
        bind: { $esc1: bindChild("escalation") },
        expect: { states: { $o1: "escalated", $esc1: "talking" } },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc1",
        seat: "$cos",
        payload: {
          _tag: "CloseRequest",
          reason: "Grant one extra round with verifier and reviewer",
        },
      },
      { expect: { states: { $esc1: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "GrantExtraReopen",
          findings: [FINDING],
          recheck: "verifier-and-reviewer",
        },
      },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { readingScope: "verifier-and-reviewer" } },
        },
      },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-er3") })
    .worldEvent(prodSizeOk("full-svc", "head-er3"), {
      bind: {
        $r3_ver: bindChild("reading", "verifier"),
        $r3_rev: bindChild("reading", "reviewer"),
      },
      expect: {
        states: { $o1: "reading", $r3_ver: "reading-verifier", $r3_rev: "reading-reviewer" },
        trail: {
          scope: "step",
          counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 2 }],
        },
      },
    })
    .bindSeat("$ver3", { binding: "case", role: "verifier", case: "$r3_ver" })
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3_rev" })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Cannot escalate before round 3 readings end",
        },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "reading", $r3_ver: "reading-verifier", $r3_rev: "reading-reviewer" },
          trail: NO_FACTS,
        },
      },
    )
    .answer({ case: "$r3_ver", seat: "$ver3", payload: READY_PROOF })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Cannot escalate while reviewer reading is open",
        },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "reading", $r3_ver: "ready", $r3_rev: "reading-reviewer" },
          trail: NO_FACTS,
        },
      },
    )
    .answer({ case: "$r3_rev", seat: "$rev3", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Extra round still failed reviewer check" },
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
        payload: { _tag: "CloseRequest", reason: "Extra reopen already spent" },
      },
      {
        expect: {
          states: { $esc2: "closed", $o1: "escalated" },
          debts: {
            $o1: {
              "chief-of-staff": escalationDebt(["AcceptWithWaiver", "EndEscalation"]),
              user: escalationDebt(["AcceptWithWaiver", "EndEscalation"]),
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
      },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "escalated" },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Closing after extra reopen did not converge" },
      },
      { expect: { states: { $o1: "escalation-closed" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: "beta",
        data: {
          project: "beta",
          title: "Extra reopen recovers to closed",
          doneWhen: "Fixed on extra round and closed",
          subtraction: "Remove superseded check",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .bindSeat("$lead2", { binding: "field", role: "lead", field: "project", value: "beta" })
    .bindSeat("$arch2", { binding: "field", role: "architect", field: "project", value: "beta" })
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer({ case: "$o2", seat: "$arch2", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o2", seat: "$lead2", payload: { _tag: "Go", decisions: [] } });

  const grantExtraReopenComplete = driveReadingRound(
    driveReadingRound(
      driveReadingRound(grantExtraReopen, {
        case: "$o2",
        lead: "$lead2",
        builder: "$b2",
        prefix: "o2_r1",
        repo: "beta-svc",
        head: "head-o2-1",
        reviewerPayload: REOPEN_BREAK,
        afterReading: "reopen",
      }),
      {
        case: "$o2",
        lead: "$lead2",
        builder: "$b2",
        prefix: "o2_r2",
        repo: "beta-svc",
        head: "head-o2-2",
        reviewerPayload: REOPEN_BREAK_STILL_OPEN,
      },
    )
      .answer(
        {
          case: "$o2",
          seat: "$lead2",
          payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
        },
        { expect: { result: { ok: false, code: "BOUND_REACHED" } } },
      )
      .answer(
        {
          case: "$o2",
          seat: "$lead2",
          payload: { _tag: "LoopEscalation", question: "One small fix left" },
        },
        {
          bind: { $esc_o2: bindChildOn("$o2", "escalation") },
          expect: { states: { $o2: "escalated" } },
        },
      )
      .answer(
        {
          case: "$esc_o2",
          seat: "$cos",
          payload: { _tag: "CloseRequest", reason: "User grants one extra reopen" },
        },
        { expect: { states: { $esc_o2: "closed", $o2: "escalated" } } },
      )
      .answer(
        {
          case: "$o2",
          seat: "$user",
          payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
        },
        { expect: { states: { $o2: "building" } } },
      ),
    {
      case: "$o2",
      lead: "$lead2",
      builder: "$b2",
      prefix: "o2_r3",
      repo: "beta-svc",
      head: "head-o2-3",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
    },
  )
    .worldEvent(ciGreen("beta-svc", "head-o2-3"))
    .answer({ case: "$o2", seat: "$lead2", payload: { _tag: "Merge", decisions: [] } })
    .worldEvent(githubMerged("beta-svc", "head-o2-3"))
    .worldEvent(mainGreen("beta-svc", "head-o2-3"))
    .worldEvent(releasePublished("beta-svc", "head-o2-3"))
    .worldEvent(prodSeen("beta", "head-o2-3"))
    .worldEvent(noRegression("beta-svc", "head-o2-3", true))
    .answer(
      {
        case: "$o2",
        seat: "$lead2",
        payload: { _tag: "Close", prune: "Closed after extra reopen" },
      },
      { expect: { states: { $o2: "closed" } } },
    )
    .build();

  const grantExtraDesignReopen = driveToShaped({
    id: "guild/story-15-escalation-grant-extra-design-reopen",
    title:
      "Story 15: GrantExtraDesignReopen resolves shaped LoopEscalation to designing, hides itself after one use, and allows recovery to Go",
    stories: ["story-15", "story-16"],
    config: cfg,
    project: "beta",
  })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Design bound reached before convergence" },
      },
      {
        bind: { $esc1: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc1: "talking" },
          data: { $o1: { escalatedFrom: "shaped" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc1",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Grant one extra design round" },
      },
      {
        expect: {
          states: { $esc1: "closed", $o1: "escalated" },
          debts: {
            $o1: {
              "chief-of-staff": escalationDebt(["GrantExtraDesignReopen", "EndEscalation"]),
              user: escalationDebt(["GrantExtraDesignReopen", "EndEscalation"]),
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [waiverFinding],
          followUp: "Not valid from shaped",
          reason: "Must be rejected because escalatedFrom is shaped",
        },
      },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraDesignReopen", findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Still not shaped after extra design round" },
      },
      { bind: { $esc2: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$esc2",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Close unmerged after extra design round" },
      },
      {
        expect: {
          states: { $esc2: "closed", $o1: "escalated" },
          debts: {
            $o1: {
              "chief-of-staff": escalationDebt(["EndEscalation"]),
              user: escalationDebt(["EndEscalation"]),
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraDesignReopen", findings: [FINDING] },
      },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Rescoping design in fresh outcome" },
      },
      { expect: { states: { $o1: "escalation-closed" } } },
    )
    .build();

  const grantExtraCiRetry = driveToMerging({
    id: "guild/story-17-escalation-ci-retry-and-waiver-blocked",
    title:
      "Story 17: ci-failed LoopEscalation forbids AcceptWithWaiver, validates GrantExtraCiRetry after with iso-utc, and supports extra CI retry or extra reopen",
    stories: ["story-15", "story-17"],
    config: cfg,
    project: "beta",
    head: "head-ci-esc",
  })
    .worldEvent(ciGreen("beta-svc", "head-ci-esc", false), {
      expect: { states: { $o1: "ci-failed" } },
    })
    .answer({
      case: "$o1",
      seat: "$lead",
      payload: { _tag: "RetryCi", after: "2026-01-01T00:05:00Z" },
    })
    .worldEvent(ciGreen("beta-svc", "head-ci-esc", false, "2026-01-01T00:05:00Z"))
    .answer({
      case: "$o1",
      seat: "$lead",
      payload: { _tag: "RetryCi", after: "2026-01-01T00:10:00Z" },
    })
    .worldEvent(ciGreen("beta-svc", "head-ci-esc", false, "2026-01-01T00:10:00Z"))
    .answer({
      case: "$o1",
      seat: "$lead",
      payload: { _tag: "RetryCi", after: "2026-01-01T00:15:00Z" },
    })
    .worldEvent(ciGreen("beta-svc", "head-ci-esc", false, "2026-01-01T00:15:00Z"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:20:00Z" } },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "ci-failed" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Three CI reruns failed on transient runner" },
      },
      {
        bind: { $esc1: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc1: "talking" },
          data: { $o1: { escalatedFrom: "ci-failed" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc1",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Grant one extra CI retry after runner fix" },
      },
      {
        expect: {
          states: { $esc1: "closed", $o1: "escalated" },
          debts: {
            $o1: {
              "chief-of-staff": escalationDebt([
                "GrantExtraReopen",
                "GrantExtraCiRetry",
                "EndEscalation",
              ]),
              user: escalationDebt(["GrantExtraReopen", "GrantExtraCiRetry", "EndEscalation"]),
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [waiverFinding],
          followUp: "Cannot waive failed CI",
          reason: "AcceptWithWaiver is forbidden from ci-failed",
        },
      },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraCiRetry", after: "2026-12-02 14:00" },
      },
      {
        expect: {
          result: refusedAt("/after", "validator:telar.std/iso-utc/1"),
          states: { $o1: "escalated" },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraCiRetry", after: "2026-01-01T00:25:00Z" },
      },
      {
        expect: {
          states: { $o1: "merging" },
          data: { $o1: { ciAfter: "2026-01-01T00:25:00Z" } },
          world: {
            awaitedChecks: [
              {
                check: "ci.green",
                args: {
                  repo: "beta-svc",
                  head: "head-ci-esc",
                  after: "2026-01-01T00:25:00Z",
                  at: "head",
                },
              },
            ],
          },
        },
      },
    )
    .worldEvent(ciGreen("beta-svc", "head-ci-esc", false, "2026-01-01T00:25:00Z"), {
      expect: { states: { $o1: "ci-failed" } },
    })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Extra CI retry also failed" },
      },
      { bind: { $esc2: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$esc2",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Reopen for builder fix instead" },
      },
      {
        expect: {
          states: { $esc2: "closed", $o1: "escalated" },
          debts: {
            $o1: {
              "chief-of-staff": escalationDebt(["GrantExtraReopen", "EndEscalation"]),
              user: escalationDebt(["GrantExtraReopen", "EndEscalation"]),
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraCiRetry", after: "2026-01-01T00:30:00Z" },
      },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    );

  const grantExtraCiRetryComplete = driveReadingRound(grantExtraCiRetry, {
    case: "$o1",
    lead: "$lead",
    builder: "$builder",
    prefix: "ci_extra_fix",
    repo: "beta-svc",
    head: "head-ci-esc-fixed",
    reviewerPayload: READY_BREAK_FIXED,
    afterReading: "accept",
  })
    .worldEvent(ciGreen("beta-svc", "head-ci-esc-fixed", true, ""))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(githubMerged("beta-svc", "head-ci-esc-fixed"))
    .worldEvent(mainGreen("beta-svc", "head-ci-esc-fixed"))
    .worldEvent(releasePublished("beta-svc", "head-ci-esc-fixed"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .build();

  const mergingConflictRecovery = driveReadingRound(
    driveReadingRound(
      driveToMerging({
        id: "guild/story-17-merging-conflict-recovery",
        title:
          "Story 17: reopen-merging returns merging to building, hitting the reopen bound unlocks merging-loop-escalation, and GrantExtraReopen recovers to merge",
        stories: ["story-15", "story-17"],
        config: cfg,
        project: "beta",
        head: "head-m1",
      }).answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
        },
        {
          expect: {
            states: { $o1: "building" },
            data: { $o1: { readingScope: "reviewer" } },
          },
        },
      ),
      {
        case: "$o1",
        lead: "$lead",
        builder: "$builder",
        prefix: "m_r2",
        repo: "beta-svc",
        head: "head-m2",
        reviewerPayload: READY_BREAK_FIXED,
        afterReading: "accept",
      },
    )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
        },
        {
          expect: {
            result: { ok: false, code: "BOUND_REACHED" },
            states: { $o1: "merging" },
          },
        },
      )
      .answer(
        {
          case: "$o1",
          seat: "$lead",
          payload: {
            _tag: "LoopEscalation",
            question: "Second merge conflict hit reopen bound while merging",
          },
        },
        {
          bind: { $esc: bindChild("escalation") },
          expect: {
            states: { $o1: "escalated", $esc: "talking" },
            data: { $o1: { escalatedFrom: "merging" } },
          },
        },
      )
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .answer(
        {
          case: "$esc",
          seat: "$cos",
          payload: { _tag: "CloseRequest", reason: "Grant extra reopen for merge conflict rebase" },
        },
        {
          expect: {
            states: { $esc: "closed", $o1: "escalated" },
            debts: {
              $o1: {
                "chief-of-staff": escalationDebt(["GrantExtraReopen", "EndEscalation"]),
                user: escalationDebt(["GrantExtraReopen", "EndEscalation"]),
              },
            },
          },
        },
      )
      .answer(
        {
          case: "$o1",
          seat: "$cos",
          payload: {
            _tag: "AcceptWithWaiver",
            waivedFindings: [waiverFinding],
            followUp: "Cannot waive merging conflict",
            reason: "AcceptWithWaiver is forbidden from merging",
          },
        },
        {
          expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "escalated" } },
        },
      )
      .answer(
        {
          case: "$o1",
          seat: "$cos",
          payload: { _tag: "GrantExtraCiRetry", after: "2026-01-01T00:10:00Z" },
        },
        {
          expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "escalated" } },
        },
      )
      .answer(
        {
          case: "$o1",
          seat: "$cos",
          payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
        },
        {
          expect: {
            states: { $o1: "building" },
            data: { $o1: { readingScope: "reviewer" } },
          },
        },
      ),
    {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "m_r3",
      repo: "beta-svc",
      head: "head-m3",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
    },
  )
    .worldEvent(ciGreen("beta-svc", "head-m3", true, ""))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(githubMerged("beta-svc", "head-m3"))
    .worldEvent(mainGreen("beta-svc", "head-m3"))
    .worldEvent(releasePublished("beta-svc", "head-m3"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .build();

  // The merge reopen bound is spent before merge-requested and a Reopen there reaches it. With no
  // github.merged observation on the head, LoopEscalation is refused, and the merge then lands.
  const mergedHeadNeverEscalated = driveReadingRound(
    driveToMerging({
      id: "guild/story-17-merge-requested-merged-head-never-escalated",
      title:
        "Story 17: LoopEscalation from merge-requested is refused until GitHub reports the head not merged, and a head GitHub then reports merged reaches main-checking",
      stories: ["story-15", "story-17"],
      config: cfg,
      project: "beta",
      head: "head-q1",
    }).answer(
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
      prefix: "q_r2",
      repo: "beta-svc",
      head: "head-q2",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
    },
  )
    .worldEvent(ciGreen("beta-svc", "head-q2", true, ""))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { result: { ok: false }, states: { $o1: "merge-requested" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "GitHub has not reported the merge yet" },
      },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "merge-requested" },
          trail: { absent: [{ kind: "step-taken", case: "$o1", to: "escalated" }] },
        },
      },
    )
    .worldEvent(githubMerged("beta-svc", "head-q2"), {
      expect: { states: { $o1: "main-checking" } },
    })
    .build();

  return {
    grantExtraReopenComplete,
    grantExtraDesignReopen,
    grantExtraCiRetryComplete,
    mergingConflictRecovery,
    mergedHeadNeverEscalated,
  };
}
