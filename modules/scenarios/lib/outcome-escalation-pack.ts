import type { ScenarioBuilder } from "telar/scenario";
import { testConfigInput } from "../../config/index.ts";
import {
  FINDING,
  READY_BREAK_FIXED,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  driveReadingRound,
  driveToReading,
  outcomeConfig,
  prodSizeOk,
  type OutcomeSeats,
  type ReadingCases,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

import {
  NO_FACTS,
  ciGreen,
  escalationDebt,
  githubMerged,
  mainGreen,
  noRegression,
  prodSeen,
  releasePublished,
} from "./outcome-checks.ts";
import { buildOutcomeEscalationGrantScenarios } from "./outcome-escalation-grant-pack.ts";

export function exhaustReadingReopen(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  repo: string,
  head2: string,
): ScenarioBuilder<ReadingCases, OutcomeSeats> {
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
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult(repo, head2) })
    .worldEvent(prodSizeOk(repo, head2), {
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
    );
}

export const ESCALATION_OPENED = { kind: "case-opened", protocol: "escalation" } as const;

// Two reading Reopens on a config that leaves maxReopenRounds at the guild default.
function twoReadingReopens(id: string, title: string, stories: readonly [string, ...string[]]) {
  const { maxReopenRounds: _teamBound, ...defaults } = testConfigInput().defaults ?? {};
  return driveReadingRound(
    driveToReading({
      id,
      title,
      stories,
      config: outcomeConfig([{ id: "beta" }], defaults),
      project: "beta",
      head: "head-d1",
    })
      .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
      .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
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
      prefix: "d_r2",
      repo: "beta-svc",
      head: "head-d2",
      reviewerPayload: REOPEN_BREAK_STILL_OPEN,
      afterReading: "reopen",
      expectReading: true,
    },
  );
}

function defaultBoundScenarios(): readonly NamedScenarioFile[] {
  const twoRoundsMerge = driveReadingRound(
    twoReadingReopens(
      "guild/story-15-default-bound-two-reading-rounds-merge",
      "Story 15: with the default reopen bound an outcome takes two reading fix rounds and merges with no escalation",
      ["story-15"],
    ),
    {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "d_r3",
      repo: "beta-svc",
      head: "head-d3",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
      expectReading: true,
    },
  )
    .worldEvent(ciGreen("beta-svc", "head-d3"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(githubMerged("beta-svc", "head-d3"), {
      expect: {
        states: { $o1: "main-checking" },
        data: { $o1: { head: "head-d3" } },
        trail: { scope: "all", counts: [{ match: ESCALATION_OPENED, equals: 0 }] },
      },
    })
    .build();

  const thirdReopenEscalates = driveReadingRound(
    twoReadingReopens(
      "guild/story-15-default-bound-third-reading-reopen-escalates",
      "Story 15: with the default reopen bound a third reading Reopen is refused and the lead escalates the loop",
      ["story-15"],
    ),
    {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "d_r3",
      repo: "beta-svc",
      head: "head-d3",
      reviewerPayload: REOPEN_BREAK_STILL_OPEN,
      expectReading: true,
    },
  )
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
        payload: { _tag: "LoopEscalation", question: "Third reading round still finds a defect" },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "reading" } },
          trail: { scope: "all", counts: [{ match: ESCALATION_OPENED, equals: 1 }] },
        },
      },
    )
    .build();

  const mergeReopenAfterReadingReopens = driveReadingRound(
    twoReadingReopens(
      "guild/story-17-default-bound-merge-reopen-after-two-reading-reopens",
      "Story 17: after two reading reopens a merge conflict still reopens from merging, and the merge reopen bound then escalates on its own",
      ["story-15", "story-17"],
    ),
    {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "d_r3",
      repo: "beta-svc",
      head: "head-d3",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
      expectReading: true,
    },
  ).answer(
    {
      case: "$o1",
      seat: "$lead",
      payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
    },
    {
      expect: {
        states: { $o1: "building" },
        trail: { scope: "all", counts: [{ match: ESCALATION_OPENED, equals: 0 }] },
      },
    },
  );
  const mergeBoundEscalates = driveReadingRound(
    driveReadingRound(mergeReopenAfterReadingReopens, {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "d_r4",
      repo: "beta-svc",
      head: "head-d4",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
      expectReading: true,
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
      prefix: "d_r5",
      repo: "beta-svc",
      head: "head-d5",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
      expectReading: true,
    },
  )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "merging" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Third merge conflict past the merge reopen bound",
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
    .build();

  return [
    {
      fileName: "97-story-15-default-bound-two-reading-rounds-merge.scenario.json",
      scenario: twoRoundsMerge,
    },
    {
      fileName: "98-story-15-default-bound-third-reading-reopen-escalates.scenario.json",
      scenario: thirdReopenEscalates,
    },
    {
      fileName: "99-story-17-default-bound-merge-reopen-after-two-reading-reopens.scenario.json",
      scenario: mergeBoundEscalates,
    },
  ];
}

export function buildOutcomeEscalationScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([
    { id: "beta", measureCommand: ["just", "measure"] },
    { id: "full", overrides: { readers: "full" } },
  ]);

  const waiverFinding = {
    title: "Minor edge case deferred",
    detail: "Null header fallback can be hardened in follow-up outcome",
    evidence: [],
  } as const;

  const acceptWithWaiver = exhaustReadingReopen(
    driveToReading({
      id: "guild/story-15-escalation-accept-with-waiver",
      title:
        "Story 15: AcceptWithWaiver after reading LoopEscalation is chief-of-staff/user only, lets lead Merge on exact waived round, and enforces CI, merge auth, and health",
      stories: ["story-15", "story-17", "story-19"],
      config: cfg,
      project: "beta",
      head: "head-w1",
    }),
    "beta-svc",
    "head-w2",
  )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Reopen bound reached with one minor deferred edge case",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "reading" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [waiverFinding],
          followUp: "Track edge case cleanup in follow-up outcome",
          reason: "Blocked while child escalation is open",
        },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "escalated", $esc: "talking" },
        },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Waive deferred finding and proceed to merge" },
      },
      {
        expect: {
          states: { $esc: "closed", $o1: "escalated" },
          debts: {
            $o1: {
              "chief-of-staff": escalationDebt([
                "AcceptWithWaiver",
                "GrantExtraReopen",
                "EndEscalation",
              ]),
              user: escalationDebt(["AcceptWithWaiver", "GrantExtraReopen", "EndEscalation"]),
            },
          },
          seatDebts: { $lead: [] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [waiverFinding],
          followUp: "Lead cannot self-waive",
          reason: "Lead is excluded from escalation resolution",
        },
      },
      {
        expect: {
          result: { ok: false, code: "WRONG_ROLE" },
          states: { $o1: "escalated" },
          trail: NO_FACTS,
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
          followUp: "Track edge case cleanup in follow-up outcome",
          reason: "Safe to merge reviewed head with narrow deferred finding",
        },
      },
      {
        expect: {
          states: { $o1: "merging" },
          data: {
            $o1: {
              waivedFindings: [waiverFinding],
              waivedFollowUp: "Track edge case cleanup in follow-up outcome",
              waivedReason: "Safe to merge reviewed head with narrow deferred finding",
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen("beta-svc", "head-w2"))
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
    .worldEvent(githubMerged("beta-svc", "head-w2"))
    .worldEvent(mainGreen("beta-svc", "head-w2"))
    .worldEvent(releasePublished("beta-svc", "head-w2"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .worldEvent(prodSeen("beta", "head-w2"), {
      expect: { states: { $o1: "closing" } },
    })
    .worldEvent(noRegression("beta-svc", "head-w2", false))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Cannot skip health gate" } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "closing" } } },
    )
    .worldEvent(noRegression("beta-svc", "head-w2", true))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Close", prune: "Removed legacy branch" } },
      { expect: { states: { $o1: "closed" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: "beta",
        data: {
          project: "beta",
          title: "Waiver is one-shot and never carries over to a later round",
          doneWhen: "Waiver cannot be reused after CI fail and a merge reopen",
          subtraction: "Remove stale fallback",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .answer({ case: "$o2", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } });

  const acceptWithWaiverComplete = driveReadingRound(
    driveReadingRound(
      driveReadingRound(acceptWithWaiver, {
        case: "$o2",
        lead: "$lead",
        builder: "$b2",
        prefix: "w2_r1",
        repo: "beta-svc",
        head: "head-w2-1",
        reviewerPayload: REOPEN_BREAK,
        afterReading: "reopen",
      }),
      {
        case: "$o2",
        lead: "$lead",
        builder: "$b2",
        prefix: "w2_r2",
        repo: "beta-svc",
        head: "head-w2-2",
        reviewerPayload: REOPEN_BREAK_STILL_OPEN,
      },
    )
      .answer(
        {
          case: "$o2",
          seat: "$lead",
          payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
        },
        { expect: { result: { ok: false, code: "BOUND_REACHED" } } },
      )
      .answer(
        {
          case: "$o2",
          seat: "$lead",
          payload: { _tag: "LoopEscalation", question: "Waive round 2 finding" },
        },
        {
          bind: { $esc_w2a: bindChildOn("$o2", "escalation") },
          expect: { states: { $o2: "escalated" } },
        },
      )
      .answer(
        {
          case: "$esc_w2a",
          seat: "$cos",
          payload: { _tag: "CloseRequest", reason: "Waive round 2 and run CI" },
        },
        { expect: { states: { $esc_w2a: "closed", $o2: "escalated" } } },
      )
      .answer(
        {
          case: "$o2",
          seat: "$cos",
          payload: {
            _tag: "AcceptWithWaiver",
            waivedFindings: [waiverFinding],
            followUp: "Track in follow-up",
            reason: "Waived for round 2 only",
          },
        },
        { expect: { states: { $o2: "merging" } } },
      )
      .worldEvent(ciGreen("beta-svc", "head-w2-2", false), {
        expect: { states: { $o2: "ci-failed" } },
      })
      .answer(
        {
          case: "$o2",
          seat: "$lead",
          payload: {
            _tag: "LoopEscalation",
            question: "CI failed on waived head after the reading reopen bound",
          },
        },
        {
          expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o2: "ci-failed" } },
        },
      )
      .answer(
        {
          case: "$o2",
          seat: "$lead",
          payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
        },
        { expect: { states: { $o2: "building" } } },
      ),
    {
      case: "$o2",
      lead: "$lead",
      builder: "$b2",
      prefix: "w2_r3",
      repo: "beta-svc",
      head: "head-w2-3",
      reviewerPayload: REOPEN_BREAK_STILL_OPEN,
    },
  )
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o2: "reading" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "Round 3 still reopened after waiver was already spent",
        },
      },
      {
        bind: { $esc_w2c: bindChildOn("$o2", "escalation") },
        expect: { states: { $o2: "escalated" } },
      },
    )
    .answer(
      {
        case: "$esc_w2c",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "No waiver left" },
      },
      {
        expect: {
          states: { $esc_w2c: "closed", $o2: "escalated" },
          debts: {
            $o2: {
              "chief-of-staff": escalationDebt(["GrantExtraReopen", "EndEscalation"]),
              user: escalationDebt(["GrantExtraReopen", "EndEscalation"]),
            },
          },
        },
      },
    )
    .answer(
      {
        case: "$o2",
        seat: "$cos",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [waiverFinding],
          followUp: "Duplicate waiver attempt",
          reason: "Must fail because waiverUsed is already set",
        },
      },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o2: "escalated" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "Waiver already spent" },
      },
      { expect: { states: { $o2: "escalation-closed" } } },
    )
    .build();

  const grants = buildOutcomeEscalationGrantScenarios(cfg);
  return [
    {
      fileName: "91-story-15-escalation-accept-with-waiver.scenario.json",
      scenario: acceptWithWaiverComplete,
    },
    {
      fileName: "92-story-15-escalation-grant-extra-reopen-and-one-shot.scenario.json",
      scenario: grants.grantExtraReopenComplete,
    },
    {
      fileName: "93-story-15-escalation-grant-extra-design-reopen.scenario.json",
      scenario: grants.grantExtraDesignReopen,
    },
    {
      fileName: "94-story-17-escalation-ci-retry-and-waiver-blocked.scenario.json",
      scenario: grants.grantExtraCiRetryComplete,
    },
    {
      fileName: "96-story-17-merging-conflict-recovery.scenario.json",
      scenario: grants.mergingConflictRecovery,
    },
    {
      fileName: "134-story-17-merge-requested-merged-head-never-escalated.scenario.json",
      scenario: grants.mergedHeadNeverEscalated,
    },
    ...defaultBoundScenarios(),
  ];
}
