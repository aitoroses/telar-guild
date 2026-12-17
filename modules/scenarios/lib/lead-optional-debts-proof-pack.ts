import { GO } from "./delivery-decisions.ts";
import {
  SIZE_REFERENCE,
  bindChild,
  driveToBuilding,
  driveToMerging,
  driveToShaped,
  outcomeFixture,
  type DesignFixture,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "the lead's optional answers while building are standing" (c-000616),
// written from its doneWhen, invariants and outOfScope alone. While another seat or the host moves
// an outcome (building, consulting, main-checking, seen-checking) the lead owes nothing on it, so
// the host wakes the lead for no debt and never marks it stuck. The lead can still pay Reprove,
// LoopEscalation, Stop and LeadEscalation from those states. A step the case needs to move on
// (merge-requested's Reopen) stays owed. Every payload is spelled out here so the proof does not
// lean on fixtures the build changes.

const FULL = "full";
const ALPHA = "alpha";

const INVARIANTS = ["Every request reaching dispatch is typed"] as const;
const OUT_OF_SCOPE = ["Transport retries"] as const;

const DESIGN: DesignFixture = {
  decisions: [],
  summary: "Require a typed request at the public dispatch boundary",
  removes: "Removes legacy switch block and duplicate helper",
  plan: [{ title: "Add typed table and remove switch", estLines: 240 }],
  estimatedLines: 240,
  sizeReference: SIZE_REFERENCE,
  changeKind: "new-shape",
  invariants: [...INVARIANTS],
  outOfScope: [...OUT_OF_SCOPE],
};
const SAME_SHAPE_DESIGN: DesignFixture = { ...DESIGN, changeKind: "same-shape" };

const CHECK = {
  title: "Untyped request is refused",
  setup: "pnpm install --frozen-lockfile",
  command: "pnpm exec vitest run dispatch",
  expected: "1 passed, 0 failed",
};
const PROOF = {
  _tag: "Written",
  scenarios: [{ kind: "case", id: "proof-scenario-1", title: "Typed dispatch proof" }],
  checks: [CHECK],
};
const PROOF_FINDING = {
  proof: CHECK.title,
  order: "Transport retries",
  detail: "The check proves retries, which the order leaves out of scope",
};
const reprove = { _tag: "Reprove", findings: [PROOF_FINDING], decisions: [] };
const STOP = { _tag: "Stop", question: "The build cannot finish" } as const;
const LOOP = { _tag: "LoopEscalation", question: "The proof still misreads the order" } as const;
const LEAD_ESCALATION = {
  _tag: "LeadEscalation",
  title: "Need a decision",
  doneWhen: "Chief of staff decides",
  area: FULL,
  question: "Is the order provable as written?",
} as const;
const ASK = {
  _tag: "Ask",
  questions: [
    {
      id: "q1",
      prompt: "Speed up the slow guide script, or raise its test timeout?",
      options: [
        { label: "Speed up the script", detail: "Shorten what the slow test runs" },
        { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
      ],
      multiSelect: false,
    },
  ],
} as const;

const BUILDER_OWES = [{ case: "$o1", shape: "outcome-build-result" }] as const;
const LEAD_OWES = [{ case: "$o1", shape: "outcome-lead-answer" }] as const;

const cfg = outcomeFixture([
  { id: FULL, overrides: { readers: "full" } },
  { id: ALPHA },
  { id: "health-na", productionReady: false },
]);

type At = "head" | "merge-commit";
const ci = (repo: string, head: string, at: At) =>
  ({ kind: "check", check: "ci.green", args: { repo, head, after: "", at }, ok: true }) as const;
const merged = (repo: string, head: string) =>
  ({ kind: "check", check: "github.merged", args: { repo, head }, ok: true }) as const;

/** designing -> shaped -> proving -> building with a proof written, on a `full` readers project. */
const toBuildingWithProof = (id: string, title: string) =>
  driveToShaped({
    id,
    title,
    stories: ["story-13"],
    config: cfg(),
    project: FULL,
    design: DESIGN,
  })
    .answer({ case: "$o1", seat: "$lead", payload: GO }, { expect: { states: { $o1: "proving" } } })
    .bindSeat("$verifier", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$verifier", payload: PROOF },
      {
        expect: {
          states: { $o1: "building" },
          seatDebts: { $lead: [], $builder: BUILDER_OWES },
        },
      },
    );

/** Reading accepted and CI green on the head: the outcome waits in merging; Merge moves it on. */
const toMergeRequested = (id: string, title: string, project: string, head: string) =>
  driveToMerging({ id, title, stories: ["story-17"], config: cfg(), project, head })
    .worldEvent(ci(`${project}-svc`, head, "head"))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    );

export function buildLeadOptionalDebtsProofScenarios(): readonly NamedScenarioFile[] {
  // A building outcome that wakes no one: the builder owes the result and the lead owes nothing,
  // yet Reprove still returns it to proving and the second Reprove's bound still gives the lead a
  // LoopEscalation that works.
  const buildingWakesNoOne = toBuildingWithProof(
    "guild/story-13-building-owes-lead-nothing",
    "Story 13: an outcome in building owes the lead nothing, Reprove and LoopEscalation stay payable, and no lead debt opens at any point of the reprove loop",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove },
      {
        expect: {
          states: { $o1: "proving" },
          seatDebts: { $lead: [], $verifier: [{ case: "$o1", shape: "proof-written" }] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: PROOF },
      {
        expect: {
          states: { $o1: "building" },
          seatDebts: { $lead: [], $builder: BUILDER_OWES },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "building" },
          seatDebts: { $lead: [] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: LOOP },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "building" } },
        },
      },
    )
    .build();

  // Stop stays payable from building, and a Reprove on an outcome that skipped proving is refused.
  const stopAndSkippedProving = driveToBuilding({
    id: "guild/story-13-building-stop-payable-skipped-proving-refuses-reprove",
    title:
      "Story 13: an outcome that skipped proving owes the lead nothing in building, refuses Reprove, and still accepts the lead's Stop",
    stories: ["story-13"],
    config: cfg(),
    project: ALPHA,
    design: SAME_SHAPE_DESIGN,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove },
      { expect: { result: { ok: false }, states: { $o1: "building" }, seatDebts: { $lead: [] } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: STOP },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "building" } },
        },
      },
    )
    .build();

  // A consulting outcome waits on the consult, not on the lead.
  const consultingWakesNoOne = driveToBuilding({
    id: "guild/story-12-consulting-owes-lead-nothing",
    title:
      "Story 12: an outcome in consulting owes the lead nothing, and the lead's LeadEscalation is still payable from it",
    stories: ["story-12"],
    config: cfg(),
    project: ALPHA,
    design: SAME_SHAPE_DESIGN,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c1: bindChild("consult") },
        expect: {
          states: { $o1: "consulting", $c1: "asked" },
          seatDebts: { $lead: [], $builder: [] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "consulting", $esc: "talking" },
        },
      },
    )
    .build();

  // main-checking is the host's: only CI on the merge commit moves it.
  const mainCheckingWakesNoOne = toMergeRequested(
    "guild/story-17-main-checking-owes-lead-nothing",
    "Story 17: an outcome in main-checking owes the lead nothing, and the lead's LeadEscalation is still payable from it",
    ALPHA,
    "head-main",
  )
    .worldEvent(merged("alpha-svc", "head-main"), {
      expect: { states: { $o1: "main-checking" }, seatDebts: { $lead: [] } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "main-checking", $esc: "talking" },
        },
      },
    )
    .build();

  // seen-checking is the host's too: green CI releases the outcome and the seen check moves it.
  const seenCheckingWakesNoOne = toMergeRequested(
    "guild/story-17-seen-checking-owes-lead-nothing",
    "Story 17: an outcome in seen-checking owes the lead nothing, and the lead's LeadEscalation is still payable from it",
    ALPHA,
    "head-seen",
  )
    .worldEvent(merged("alpha-svc", "head-seen"), {
      expect: { states: { $o1: "main-checking" } },
    })
    .worldEvent(ci("alpha-svc", "head-seen", "merge-commit"), {
      expect: { states: { $o1: "release-waiting" }, seatDebts: { $lead: [] } },
    })
    .worldEvent(
      {
        kind: "check",
        check: "release.published",
        args: { repo: "alpha-svc", head: "head-seen", attempt: "" },
        ok: true,
      },
      { expect: { states: { $o1: "seen-checking" }, seatDebts: { $lead: [] } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "seen-checking", $esc: "talking" },
        },
      },
    )
    .build();

  // A debt with a moving variant stays owed: merge-requested's Reopen moves the case when GitHub
  // reports the head not merged (ADR 0094).
  const mergeRequestedStaysOwed = toMergeRequested(
    "guild/story-15-merge-requested-still-owes-lead",
    "Story 15: an outcome in merge-requested still owes the lead its answer, because Reopen moves the case when the merge did not happen",
    ALPHA,
    "head-merge",
  )
    .worldEvent(
      {
        kind: "check",
        check: "github.merged",
        args: { repo: "alpha-svc", head: "head-merge" },
        ok: false,
      },
      { expect: { states: { $o1: "merge-requested" }, seatDebts: { $lead: LEAD_OWES } } },
    )
    .build();

  return [
    {
      fileName: "lead-optional-debts-building-wakes-no-one.scenario.json",
      scenario: buildingWakesNoOne,
    },
    {
      fileName: "lead-optional-debts-stop-and-skipped-proving.scenario.json",
      scenario: stopAndSkippedProving,
    },
    {
      fileName: "lead-optional-debts-consulting-wakes-no-one.scenario.json",
      scenario: consultingWakesNoOne,
    },
    {
      fileName: "lead-optional-debts-main-checking-wakes-no-one.scenario.json",
      scenario: mainCheckingWakesNoOne,
    },
    {
      fileName: "lead-optional-debts-seen-checking-wakes-no-one.scenario.json",
      scenario: seenCheckingWakesNoOne,
    },
    {
      fileName: "lead-optional-debts-merge-requested-stays-owed.scenario.json",
      scenario: mergeRequestedStaysOwed,
    },
  ];
}
