import {
  FINDING,
  bindChild,
  buildResult,
  driveReadingRound,
  driveToMerging,
  outcomeConfig,
  prodSizeOk,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a merge GitHub refuses can leave merge-requested through a reopen",
// written from its doneWhen, invariants and outOfScope alone. A Merge is recorded, GitHub never
// merges the head, and the lead reopens from merge-requested with the refusal as a finding; the
// builder rebases and the new head is read and merged. A head GitHub reports merged is never
// reopened, and the reopen shares the merge-reopens bound and its one-shot extra grant.

const ci = (repo: string, head: string) =>
  ({
    kind: "check",
    check: "ci.green",
    args: { repo, head, after: "", at: "head" },
    ok: true,
  }) as const;
const merged = (repo: string, head: string, ok: boolean) =>
  ({ kind: "check", check: "github.merged", args: { repo, head }, ok }) as const;
const step = (from: string, to: string) => ({ kind: "step-taken", case: "$o1", from, to }) as const;

const MERGE = { _tag: "Merge", decisions: [] } as const;
const CONFLICT = {
  ...FINDING,
  title: "GitHub refused the merge",
  detail: "The pull request conflicts with the default branch and was not merged.",
} as const;
const READY_REBASED = {
  _tag: "Ready",
  findings: [],
  testFindings: [],
  priorResolutions: [
    { title: CONFLICT.title, status: "fixed", note: "Rebased onto the default branch" },
  ],
} as const;
const REOPEN = {
  _tag: "Reopen",
  decisions: [],
  findings: [CONFLICT],
  recheck: "reviewer",
} as const;
const LOOP = { _tag: "LoopEscalation", question: "GitHub keeps refusing the merge" } as const;
const GRANT = { _tag: "GrantExtraReopen", findings: [CONFLICT], recheck: "reviewer" } as const;

const cfg = outcomeConfig([{ id: "alpha" }]);
const REPO = "alpha-svc";

type Opts = { readonly id: string; readonly title: string; readonly head: string };

/** Reading accepted, CI green on the head, Merge recorded: the outcome waits in merge-requested. */
function toMergeRequested(o: Opts) {
  return driveToMerging({
    ...o,
    stories: ["story-15", "story-17"],
    config: cfg,
    project: "alpha",
  })
    .worldEvent(ci(REPO, o.head))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    );
}

/** Builder delivers a rebased head, the reviewer reads it Ready, it goes green and Merge is recorded. */
function rebaseAndMerge(b: ReturnType<typeof driveToMerging>, prefix: string, head: string) {
  return driveReadingRound(b, {
    case: "$o1",
    lead: "$lead",
    builder: "$builder",
    prefix,
    repo: REPO,
    head,
    reviewerPayload: READY_REBASED,
    afterReading: "accept",
  })
    .worldEvent(ci(REPO, head))
    .answer({ case: "$o1", seat: "$lead", payload: MERGE });
}

export function buildOutcomeMergeRequestedProofScenarios(): readonly NamedScenarioFile[] {
  const refusedRecovers = rebaseAndMerge(
    toMergeRequested({
      id: "guild/story-17-merge-requested-refused-merge-reopens",
      title:
        "Story 17: Merge is recorded but GitHub never merges the head; the lead reopens from merge-requested with the conflict as a finding, and the rebased head is read and merges",
      head: "head-conflict",
    })
      .worldEvent(merged(REPO, "head-conflict", false), {
        expect: { states: { $o1: "merge-requested" } },
      })
      .answer(
        { case: "$o1", seat: "$lead", payload: REOPEN },
        {
          expect: {
            states: { $o1: "building" },
            data: { $o1: { readingScope: "reviewer", priorFindings: [CONFLICT] } },
            trail: {
              scope: "step",
              contains: [step("merge-requested", "reopening"), step("reopening", "building")],
            },
          },
        },
      ),
    "rebase",
    "head-rebased",
  )
    .worldEvent(merged(REPO, "head-rebased", true), {
      expect: {
        states: { $o1: "main-checking" },
        trail: { scope: "step", contains: [step("merge-requested", "main-checking")] },
      },
    })
    .build();

  const mergedNeverReopened = toMergeRequested({
    id: "guild/story-17-merge-requested-reopen-needs-unmerged-observation",
    title:
      "Story 17: Reopen from merge-requested is refused until GitHub is observed not to have merged the head, and a head GitHub then reports merged still moves to main-checking",
    head: "head-pending",
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "merge-requested" },
          trail: { absent: [{ kind: "step-taken", case: "$o1", to: "building" }] },
        },
      },
    )
    .worldEvent(merged(REPO, "head-pending", false), {
      expect: { states: { $o1: "merge-requested" } },
    })
    .worldEvent(merged(REPO, "head-pending", true), {
      expect: {
        states: { $o1: "main-checking" },
        trail: { scope: "step", contains: [step("merge-requested", "main-checking")] },
      },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "main-checking" },
          trail: { absent: [{ kind: "step-taken", case: "$o1", to: "building" }] },
        },
      },
    )
    .build();

  // The team bound is one. A Reopen from merging spends the merge-reopens bound, so the Reopen
  // from merge-requested reaches it; LoopEscalation from merge-requested recovers through
  // GrantExtraReopen, and a second grant on the same outcome is refused.
  const sharedBound = rebaseAndMerge(
    driveToMerging({
      id: "guild/story-17-merge-requested-shared-reopen-bound",
      title:
        "Story 17: Reopen from merge-requested shares the merge-reopens bound with merging, LoopEscalation from merge-requested recovers through an extra reopen, and that extra reopen is one-shot",
      stories: ["story-15", "story-17"],
      config: cfg,
      project: "alpha",
      head: "head-b1",
    }).answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { states: { $o1: "building" } } },
    ),
    "b2",
    "head-b2",
  )
    .worldEvent(merged(REPO, "head-b2", false), {
      expect: { states: { $o1: "merge-requested" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "merge-requested" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: LOOP },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "merge-requested" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Rebase once more" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT },
      { expect: { states: { $o1: "building" } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult(REPO, "head-b3") })
    .worldEvent(prodSizeOk(REPO, "head-b3"), {
      bind: { $r3: bindChild("reading", "reviewer") },
      expect: { states: { $o1: "reading" } },
    })
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3" })
    .answer({ case: "$r3", seat: "$rev3", payload: READY_REBASED })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ci(REPO, "head-b3"))
    .answer({ case: "$o1", seat: "$lead", payload: MERGE })
    .worldEvent(merged(REPO, "head-b3", false), {
      expect: { states: { $o1: "merge-requested" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: LOOP },
      { bind: { $esc2: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      { case: "$esc2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "No more rounds" } },
      { expect: { states: { $esc2: "closed", $o1: "escalated" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT },
      { expect: { result: { ok: false }, states: { $o1: "escalated" } } },
    )
    .build();

  return [
    {
      fileName: "131-story-17-merge-requested-refused-merge-reopens.scenario.json",
      scenario: refusedRecovers,
    },
    {
      fileName: "132-story-17-merge-requested-reopen-needs-unmerged-observation.scenario.json",
      scenario: mergedNeverReopened,
    },
    {
      fileName: "133-story-17-merge-requested-shared-reopen-bound.scenario.json",
      scenario: sharedBound,
    },
  ];
}
