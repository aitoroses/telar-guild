import {
  FINDING,
  READY_BREAK,
  READY_BREAK_FIXED,
  REOPEN_BREAK,
  bindChild,
  buildResult,
  driveToReading,
  outcomeConfig,
  prodSizeOk,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "Give a reading with an exhausted retry limit a way out", written from
// the order and the design's lead-paid `reading-abandon` contract ({ reason }). A reviewer that
// keeps answering Ready without resolving the prior finding exhausts the reading's retry limit.
// The reading must then end through a lead step, after which the lead can Reopen or escalate the
// outcome, and Accept stays gated on a Ready reading.

const MISS = READY_BREAK; // Ready with priorResolutions [] never settles the prior finding.
const ABANDON_REASON = "The reviewer exhausted its resolution retries on the prior finding";
const REOPEN = { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" } as const;

function exhaustSecondRound(o: {
  readonly id: string;
  readonly title: string;
  readonly stories: readonly [string, ...string[]];
  readonly project: string;
  readonly maxReopenRounds?: number;
}) {
  const repo = `${o.project}-svc`;
  const cfg = outcomeConfig([
    {
      id: o.project,
      ...(o.maxReopenRounds !== undefined
        ? { overrides: { maxReopenRounds: o.maxReopenRounds } }
        : {}),
    },
  ]);
  const miss = { expect: { states: { $o1: "reading", $r2: "reading-reviewer" } } } as const;
  return (
    driveToReading({
      id: o.id,
      title: o.title,
      stories: o.stories,
      config: cfg,
      project: o.project,
      head: "head-a",
    })
      .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
      .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
      .answer(
        { case: "$o1", seat: "$lead", payload: REOPEN },
        { expect: { states: { $o1: "building" } } },
      )
      .answer({ case: "$o1", seat: "$builder", payload: buildResult(repo, "head-b") })
      .worldEvent(prodSizeOk(repo, "head-b"), {
        bind: { $r2: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      })
      .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
      // Miss 1. Before the limit is reached the lead cannot end the reading.
      .answer({ case: "$r2", seat: "$rev2", payload: MISS }, miss)
      .answer(
        { case: "$r2", seat: "$lead", payload: { reason: ABANDON_REASON } },
        {
          expect: {
            result: { ok: false },
            states: { $o1: "reading", $r2: "reading-reviewer" },
            trail: { scope: "step", absent: [{}] },
          },
        },
      )
      // Misses 2 and 3 still return the reading to the reviewer.
      .answer({ case: "$r2", seat: "$rev2", payload: MISS }, miss)
      .answer({ case: "$r2", seat: "$rev2", payload: MISS }, miss)
      // Miss 4 exhausts the limit: the reading is held unresolved, not ended.
      .answer(
        { case: "$r2", seat: "$rev2", payload: MISS },
        { expect: { states: { $o1: "reading", $r2: "resolving-ready" } } },
      )
      // The reviewer's corrected verdict no longer moves the reading.
      .answer(
        { case: "$r2", seat: "$rev2", payload: READY_BREAK_FIXED },
        {
          expect: {
            result: { ok: false },
            states: { $o1: "reading", $r2: "resolving-ready" },
          },
        },
      )
      // The stuck reading has not ended, so the outcome cannot move yet: this is the dead end.
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
        { expect: { result: { ok: false }, states: { $o1: "reading" } } },
      )
      // The lead ends the reading with a reason.
      .answer(
        { case: "$r2", seat: "$lead", payload: { reason: ABANDON_REASON } },
        {
          expect: {
            states: { $o1: "reading", $r2: "abandoned" },
            data: { $r2: { abandonedReason: ABANDON_REASON } },
            trail: { contains: [{ kind: "step-taken", case: "$r2", to: "abandoned" }] },
          },
        },
      )
      // An abandoned reading is not a Ready reading: Accept stays gated.
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
        { expect: { result: { ok: false }, states: { $o1: "reading", $r2: "abandoned" } } },
      )
  );
}

export function buildOutcomeExhaustedReadingProofScenarios(): readonly NamedScenarioFile[] {
  const reopenRecovers = exhaustSecondRound({
    id: "guild/story-21-exhausted-reading-abandoned-then-reopened",
    title:
      "Story 21: a reviewer that exhausts the reading's retry limit leaves a reading the lead abandons, then the lead reopens the outcome and the next round merges",
    stories: ["story-21"],
    project: "gamma",
    maxReopenRounds: 2,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { states: { $o1: "building" }, data: { $o1: { priorFindings: [FINDING] } } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("gamma-svc", "head-c") })
    .worldEvent(prodSizeOk("gamma-svc", "head-c"), {
      bind: { $r3: bindChild("reading", "reviewer") },
      expect: { states: { $o1: "reading", $r3: "reading-reviewer" } },
    })
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3" })
    .answer(
      { case: "$r3", seat: "$rev3", payload: READY_BREAK_FIXED },
      { expect: { states: { $r3: "ready" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();

  const escalationRecovers = exhaustSecondRound({
    id: "guild/story-15-exhausted-reading-abandoned-then-loop-escalated",
    title:
      "Story 15: with the reopen bound spent, an abandoned exhausted reading still lets the lead LoopEscalate and the chief of staff accept with a waiver",
    stories: ["story-15", "story-21"],
    project: "delta",
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "reading" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "The reviewer exhausted its retries and the reopen bound is spent",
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
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Waive the unresolved finding and merge" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [FINDING],
          followUp: "Track the empty input case in a follow-up outcome",
          reason: "The fix landed and the reviewer could not record it",
        },
      },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();

  return [
    {
      fileName: "111-story-21-exhausted-reading-abandoned-then-reopened.scenario.json",
      scenario: reopenRecovers,
    },
    {
      fileName: "112-story-15-exhausted-reading-abandoned-then-loop-escalated.scenario.json",
      scenario: escalationRecovers,
    },
  ];
}
