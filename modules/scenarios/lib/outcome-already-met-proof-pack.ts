import {
  FINDING,
  READY_BREAK,
  READY_BREAK_FIXED,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  bindChild,
  buildResult,
  driveToBuilding,
  outcomeConfig,
  prodSizeOk,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "an AlreadyMet result closes without a pull request instead of waiting in
// merge-requested", written from its doneWhen, invariants and outOfScope alone. An AlreadyMet
// result is still read and accepted, then leaves accepted for released with no Merge, no
// github.merged and no main CI. A Built result after a Reopen takes today's merge path and gates,
// and AcceptWithWaiver on an AlreadyMet round skips the merge path the same way.

const ci = (repo: string, head: string, at: "head" | "merge-commit") =>
  ({ kind: "check", check: "ci.green", args: { repo, head, after: "", at }, ok: true }) as const;
const merged = (repo: string, head: string) =>
  ({ kind: "check", check: "github.merged", args: { repo, head }, ok: true }) as const;
const seen = (project: string, head: string) =>
  ({ kind: "check", check: "production.seen", args: { project, head }, ok: true }) as const;
const healthy = (repo: string, head: string) =>
  ({ kind: "check", check: "health.no-regression", args: { repo, head }, ok: true }) as const;
const step = (from: string, to: string) => ({ kind: "step-taken", case: "$o1", from, to }) as const;
const NO_MERGE_PATH = {
  scope: "step",
  absent: [
    { kind: "step-taken", case: "$o1", to: "merging" },
    { kind: "step-taken", case: "$o1", to: "merge-requested" },
    { kind: "step-taken", case: "$o1", to: "main-checking" },
  ],
} as const;

const cfg = outcomeConfig([{ id: "beta" }]);
const PROJECT = "beta";
const REPO = "beta-svc";
const MAIN_HEAD = "head-main";
const metBy = { kind: "commit", id: MAIN_HEAD, title: "Order already met on the default branch" };
const ALREADY_MET = { _tag: "AlreadyMet", repo: REPO, head: MAIN_HEAD, metBy } as const;
const ACCEPT = { _tag: "Accept", decisions: [] } as const;
const MERGE = { _tag: "Merge", decisions: [] } as const;
const CLOSE = { _tag: "Close", prune: "Nothing new to prune" } as const;
const REOPEN = { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" } as const;
const WAIVED = {
  title: "Minor edge case deferred",
  detail: "Null header fallback can be hardened in a follow-up outcome",
  evidence: [],
} as const;

export function buildOutcomeAlreadyMetProofScenarios(): readonly NamedScenarioFile[] {
  const closesWithoutPr = driveToBuilding({
    id: "guild/story-12-already-met-closes-without-pull-request",
    title:
      "Story 12: an AlreadyMet result is read and accepted, then closes with no pull request, no Merge, no github.merged and no main CI",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ALREADY_MET },
      {
        bind: { $m_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" }, data: { $o1: { resultKind: "already-met" } } },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: ACCEPT },
      { expect: { result: { ok: false }, states: { $o1: "reading" } } },
    )
    .bindSeat("$rev_m", { binding: "case", role: "reviewer", case: "$m_rev" })
    .answer({ case: "$m_rev", seat: "$rev_m", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: ACCEPT },
      {
        expect: {
          states: { $o1: "seen-checking" },
          trail: {
            scope: "step",
            contains: [step("reading", "accepted"), step("accepted", "released")],
            absent: NO_MERGE_PATH.absent,
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { result: { ok: false }, states: { $o1: "seen-checking" } } },
    )
    .worldEvent(seen(PROJECT, MAIN_HEAD))
    .worldEvent(healthy(REPO, MAIN_HEAD))
    .answer(
      { case: "$o1", seat: "$lead", payload: CLOSE },
      { expect: { states: { $o1: "closed" }, trail: NO_MERGE_PATH } },
    )
    .build();

  const reopenedToBuilt = driveToBuilding({
    id: "guild/story-12-already-met-reopened-to-built-takes-merge-path",
    title:
      "Story 12: a Reopen after AlreadyMet that ends in Built sets resultKind back to built and takes the merge path with every gate",
    stories: ["story-12", "story-17"],
    config: cfg,
    project: PROJECT,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ALREADY_MET },
      {
        bind: { $m_rev: bindChild("reading", "reviewer") },
        expect: { data: { $o1: { resultKind: "already-met" } } },
      },
    )
    .bindSeat("$rev_m", { binding: "case", role: "reviewer", case: "$m_rev" })
    .answer({ case: "$m_rev", seat: "$rev_m", payload: REOPEN_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { states: { $o1: "building" } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult(REPO, "head-b2") })
    .worldEvent(prodSizeOk(REPO, "head-b2"), {
      bind: { $b_rev: bindChild("reading", "reviewer") },
      expect: { states: { $o1: "reading" }, data: { $o1: { resultKind: "built" } } },
    })
    .bindSeat("$rev_b", { binding: "case", role: "reviewer", case: "$b_rev" })
    .answer({ case: "$b_rev", seat: "$rev_b", payload: READY_BREAK_FIXED })
    .answer(
      { case: "$o1", seat: "$lead", payload: ACCEPT },
      {
        expect: {
          states: { $o1: "merging" },
          trail: {
            scope: "step",
            contains: [step("accepted", "merging")],
            absent: [{ kind: "step-taken", case: "$o1", to: "released" }],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "merging" } } },
    )
    .worldEvent(ci(REPO, "head-b2", "head"))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(merged(REPO, "head-b2"), { expect: { states: { $o1: "main-checking" } } })
    .worldEvent(ci(REPO, "head-b2", "merge-commit"), {
      expect: { states: { $o1: "release-waiting" } },
    })
    .worldEvent(
      {
        kind: "check",
        check: "release.published",
        args: { repo: REPO, head: "head-b2", attempt: "" },
        ok: true,
      },
      { expect: { states: { $o1: "seen-checking" } } },
    )
    .build();

  const waiverSkipsMerge = driveToBuilding({
    id: "guild/story-15-already-met-waiver-skips-merge-path",
    title:
      "Story 15: AcceptWithWaiver on an AlreadyMet round lands in accepted and leaves for released without the merge path",
    stories: ["story-12", "story-15"],
    config: cfg,
    project: PROJECT,
  })
    .answer({ case: "$o1", seat: "$builder", payload: buildResult(REPO, "head-w1") })
    .worldEvent(prodSizeOk(REPO, "head-w1"), { bind: { $r1: bindChild("reading", "reviewer") } })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r1" })
    .answer({ case: "$r1", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ALREADY_MET },
      { bind: { $r2: bindChild("reading", "reviewer") } },
    )
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer({ case: "$r2", seat: "$rev2", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "reading" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Reopen bound reached on a met order" },
      },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Waive and proceed" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [WAIVED],
          followUp: "Track the edge case in a follow-up outcome",
          reason: "The met head is safe with one narrow deferred finding",
        },
      },
      {
        expect: {
          states: { $o1: "seen-checking" },
          trail: {
            scope: "step",
            contains: [step("escalated", "accepted"), step("accepted", "released")],
            absent: NO_MERGE_PATH.absent,
          },
        },
      },
    )
    .worldEvent(seen(PROJECT, MAIN_HEAD))
    .worldEvent(healthy(REPO, MAIN_HEAD))
    .answer(
      { case: "$o1", seat: "$lead", payload: CLOSE },
      { expect: { states: { $o1: "closed" }, trail: NO_MERGE_PATH } },
    )
    .build();

  return [
    {
      fileName: "511-story-12-already-met-closes-without-pull-request.scenario.json",
      scenario: closesWithoutPr,
    },
    {
      fileName: "512-story-12-already-met-reopened-to-built-takes-merge-path.scenario.json",
      scenario: reopenedToBuilt,
    },
    {
      fileName: "513-story-15-already-met-waiver-skips-merge-path.scenario.json",
      scenario: waiverSkipsMerge,
    },
  ];
}
