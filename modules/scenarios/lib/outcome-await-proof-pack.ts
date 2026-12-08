import {
  FINDING,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  driveToBuilding,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a seat waiting on another case says so on the trail, so the host wakes it",
// written from its doneWhen, invariants and outOfScope alone. A builder that depends on a sibling
// case answers Await naming it; the outcome waits in awaiting owing nothing, and steps back to
// building on the very fact that ends the sibling, with no answer of its own and awaits cleared.
// The lead's Stop leaves awaiting, so an awaited case that never ends cannot strand the outcome.

const cfg = outcomeConfig([{ id: "beta" }]);
const PROJECT = "beta";
const REPO = "beta-svc";
const AWAIT = {
  _tag: "Await",
  cases: ["$o2"],
  reason: "The build needs the sibling's change on the default branch first",
  decisions: [],
} as const;
const step = (from: string, to: string) => ({ kind: "step-taken", case: "$o1", from, to }) as const;
const closeRequest = (reason: string) => ({ _tag: "CloseRequest", reason }) as const;
const stop = (question: string) => ({ _tag: "Stop", question }) as const;

/** $o1 is building; a sibling outcome $o2 in the same project is also building. */
const withSibling = (id: string, title: string) =>
  driveToBuilding({ id, title, stories: ["story-12"], config: cfg, project: PROJECT })
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Sibling change the first build depends on",
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$architect",
        payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
      },
      { expect: { states: { $o2: "shaped" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o2: "building" } } },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$o1", seat: "$builder", payload: AWAIT },
      {
        expect: {
          states: { $o1: "awaiting", $o2: "building" },
          data: { $o1: { awaits: ["$o2"] } },
          debts: { $o1: {} },
          seatDebts: { $builder: [] },
          trail: { scope: "step", contains: [step("building", "awaiting")] },
        },
      },
    );

export function buildOutcomeAwaitProofScenarios(): readonly NamedScenarioFile[] {
  const wakesOnSiblingEnd = withSibling(
    "guild/story-12-await-wakes-builder-when-sibling-ends",
    "Story 12: a builder's Await on a sibling parks its outcome in awaiting owing nothing, and the fact that ends the sibling steps it back to building with awaits cleared",
  )
    // While the sibling is open nothing moves the waiting outcome, and the builder cannot answer.
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(REPO, "head-early") },
      { expect: { result: { ok: false }, states: { $o1: "awaiting" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: stop("The sibling cannot finish") },
      {
        bind: { $esc2: bindChildOn("$o2", "escalation") },
        expect: { states: { $o2: "escalated", $o1: "awaiting" }, debts: { $o1: {} } },
      },
    )
    .answer(
      { case: "$esc2", seat: "$cos", payload: closeRequest("End the sibling") },
      { expect: { states: { $esc2: "closed", $o2: "escalated", $o1: "awaiting" } } },
    )
    // The sibling's end is the only cause: the waiting outcome steps on the same fact.
    .answer(
      { case: "$o2", seat: "$cos", payload: { _tag: "EndEscalation", reason: "Rescoped" } },
      {
        expect: {
          states: { $o2: "escalation-closed", $o1: "building" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $builder: [{ case: "$o1", shape: "outcome-build-result" }] },
          trail: { scope: "step", contains: [step("awaiting", "building")] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(REPO, "head-after-wait") },
      {
        bind: { $r_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .build();

  const stopLeavesAwaiting = withSibling(
    "guild/story-15-stop-leaves-awaiting",
    "Story 15: the lead's Stop leaves awaiting for escalated from building, and GrantExtraReopen resumes the build with awaits cleared while the sibling is still open",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: stop("The awaited case will never end") },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $o2: "building" },
          data: { $o1: { escalatedFrom: "building" } },
        },
      },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: closeRequest("Resume the build without waiting") },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "GrantExtraReopen",
          findings: [FINDING],
          recheck: "reviewer",
        },
      },
      {
        expect: {
          states: { $o1: "building", $o2: "building" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $builder: [{ case: "$o1", shape: "outcome-build-result" }] },
        },
      },
    )
    .build();

  return [
    {
      fileName: "533-story-12-await-wakes-builder-when-sibling-ends.scenario.json",
      scenario: wakesOnSiblingEnd,
    },
    {
      fileName: "534-story-15-stop-leaves-awaiting.scenario.json",
      scenario: stopLeavesAwaiting,
    },
  ];
}
