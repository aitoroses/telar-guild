import {
  LARGE_DESIGN,
  READING_BIND,
  READY_BREAK,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "one chief-of-staff answer ends an outcome in reading as withdrawn, ends its
// open children and closes its open PRs unmerged", written from its doneWhen, invariants and
// outOfScope alone. Withdraw works from every state before merge (building, proving, awaiting,
// consulting, reading, merging, ci-failed, splitting and a pre-merge escalation), ends the open
// children with the outcome, and requests the close-PRs action once, when the case ends. It is
// refused after the merge request and on a split parent with open parts. An open escalation that
// ordered an independent outcome keeps the outcome in withdrawing, so that order survives.

const ALPHA = "alpha";
const FULL = "full";
const OTHER = "gamma";
const REASON = "Nobody wants this work any more";
const CLOSE_PRS = "guild/action/github-close-outcome-prs/1";

const cfg = outcomeConfig([
  { id: ALPHA },
  { id: FULL, overrides: { readers: "full" } },
  { id: OTHER },
]);

const withdraw = (reason: string = REASON) => ({ _tag: "Withdraw", reason }) as const;
const requested = { kind: "action-requested", case: "$o1" } as const;
const GO = { _tag: "Go", decisions: [] } as const;

const AWAIT = {
  _tag: "Await",
  cases: ["$o2"],
  reason: "The build needs the sibling's change first",
  decisions: [],
} as const;
const ASK = {
  _tag: "Ask",
  questions: [{ id: "q1", prompt: "Which seam first", multiSelect: false, options: [] }],
} as const;
const STOP = { _tag: "Stop", question: "Is this still wanted" } as const;

function start(id: string, title: string, project: string = ALPHA) {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({
      clockStart: "2026-01-01T00:00:00Z",
      actions: { [CLOSE_PRS]: { returns: { closed: [] } } },
    })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: project,
        data: {
          project,
          title,
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: project,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" });
}

const toShaped = (id: string, title: string, project: string = ALPHA) =>
  start(id, title, project).answer(
    { case: "$o1", seat: "$architect", payload: { ...SMALL_DESIGN } },
    { expect: { states: { $o1: "shaped" } } },
  );

const toBuilding = (id: string, title: string) =>
  toShaped(id, title).answer(
    { case: "$o1", seat: "$lead", payload: GO },
    { expect: { states: { $o1: "building" } } },
  );

const toReading = (id: string, title: string) =>
  toBuilding(id, title).answer(
    { case: "$o1", seat: "$builder", payload: buildResult(`${ALPHA}-svc`, "head-a") },
    { bind: READING_BIND, expect: { states: { $o1: "reading" } } },
  );

const toMerging = (id: string, title: string) =>
  toReading(id, title)
    .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      { case: "$r_rev", seat: "$rev", payload: READY_BREAK },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    );

const ci = (ok: boolean) =>
  ({
    kind: "check",
    check: "ci.green",
    args: { repo: `${ALPHA}-svc`, head: "head-a", after: "", at: "head" },
    ok,
  }) as const;

/** The outcome ends withdrawn with its reason, nobody owes a debt on it, and the close-PRs action was requested once. */
const endsWithdrawn = {
  expect: {
    states: { $o1: "withdrawn" },
    phases: { $o1: "closed" },
    data: { $o1: { abandonedReason: REASON } },
    debts: { $o1: {} },
    seatDebts: { $lead: [], $builder: [], $architect: [] },
    trail: { scope: "step", counts: [{ match: requested, equals: 1 }] },
  },
} as const;

export function buildOutcomeWithdrawStatesProofScenarios(): readonly NamedScenarioFile[] {
  const building = toBuilding(
    "guild/story-12-withdraw-from-building-requests-the-pr-close-once",
    "Story 12: the chief of staff withdraws an outcome in building with a reason, the case ends withdrawn, nobody owes a debt on it and the close-PRs action is requested once",
  )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw("") },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "building" },
          trail: { scope: "step", absent: [requested] },
        },
      },
    )
    .answer({ case: "$o1", seat: "$cos", payload: withdraw() }, endsWithdrawn)
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(`${ALPHA}-svc`, "head-a") },
      { expect: { result: { ok: false }, states: { $o1: "withdrawn" } } },
    )
    .build();

  const byUser = toBuilding(
    "guild/story-12-user-withdraws-from-building",
    "Story 12: the user can withdraw an outcome in building with the same answer",
  )
    .answer({ case: "$o1", seat: "$user", payload: withdraw() }, endsWithdrawn)
    .build();

  const proving = start(
    "guild/story-12-withdraw-from-proving-ends-the-proof-debt",
    "Story 12: withdrawing an outcome in proving ends it withdrawn and the verifier's proof debt disappears",
    FULL,
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: { ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer({ case: "$o1", seat: "$lead", payload: GO }, { expect: { states: { $o1: "proving" } } })
    .bindSeat("$ver", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          phases: { $o1: "closed" },
          data: { $o1: { abandonedReason: REASON } },
          seatDebts: { $ver: [], $lead: [], $builder: [] },
          trail: { scope: "step", counts: [{ match: requested, equals: 1 }] },
        },
      },
    )
    .build();

  const awaiting = toBuilding(
    "guild/story-12-withdraw-from-awaiting-ends-the-outcome",
    "Story 12: withdrawing an outcome that awaits a sibling ends it withdrawn and leaves the sibling untouched",
  )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: ALPHA,
        data: {
          project: ALPHA,
          title: "Sibling change",
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: AWAIT },
      { expect: { states: { $o1: "awaiting" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn", $o2: "designing" },
          phases: { $o1: "closed", $o2: "open" },
          data: { $o1: { abandonedReason: REASON } },
          seatDebts: { $builder: [] },
          trail: { scope: "step", counts: [{ match: requested, equals: 1 }] },
        },
      },
    )
    .build();

  const consulting = toBuilding(
    "guild/story-12-withdraw-from-consulting-ends-the-open-consult",
    "Story 12: withdrawing an outcome in consulting ends it withdrawn and ends the open consult with it",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c1: bindChild("consult") },
        expect: { states: { $o1: "consulting" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          phases: { $o1: "closed", $c1: "cancelled" },
          data: { $o1: { abandonedReason: REASON } },
          trail: { scope: "step", counts: [{ match: requested, equals: 1 }] },
        },
      },
    )
    .build();

  const reading = toReading(
    "guild/story-12-withdraw-from-reading-ends-the-open-readings",
    "Story 12: one chief-of-staff answer ends an outcome in reading as withdrawn, ends its open reading and requests the PR close",
  )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          phases: { $o1: "closed", $r_rev: "cancelled" },
          data: { $o1: { abandonedReason: REASON } },
          seatDebts: { $lead: [], $builder: [] },
          trail: { scope: "step", counts: [{ match: requested, equals: 1 }] },
        },
      },
    )
    .build();

  const merging = toMerging(
    "guild/story-12-withdraw-from-merging",
    "Story 12: withdrawing an accepted outcome waiting to merge ends it withdrawn and requests the PR close",
  )
    .answer({ case: "$o1", seat: "$cos", payload: withdraw() }, endsWithdrawn)
    .build();

  const ciFailed = toMerging(
    "guild/story-12-withdraw-from-ci-failed",
    "Story 12: withdrawing an outcome whose CI failed before merge ends it withdrawn and requests the PR close",
  )
    .worldEvent(ci(false), { expect: { states: { $o1: "ci-failed" } } })
    .answer({ case: "$o1", seat: "$cos", payload: withdraw() }, endsWithdrawn)
    .build();

  const afterMergeRequest = toMerging(
    "guild/story-12-withdraw-is-refused-after-the-merge-request",
    "Story 12: once the merge is requested Withdraw is refused, the outcome stays and no PR close is requested",
  )
    .worldEvent(ci(true))
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "merge-requested" },
          trail: { scope: "all", absent: [requested] },
        },
      },
    )
    .build();

  const splitting = start(
    "guild/story-12-withdraw-from-splitting",
    "Story 12: withdrawing an outcome the lead has not yet split ends it withdrawn and requests the PR close",
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: { ...LARGE_DESIGN, changeKind: "same-shape" } },
      {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds_cheap", cheapSeat("$ds"))
    .answer(
      { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("split") },
      { expect: { states: { $o1: "splitting" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          phases: { $o1: "closed" },
          data: { $o1: { abandonedReason: REASON } },
          seatDebts: { $lead: [] },
          trail: { scope: "step", counts: [{ match: requested, equals: 1 }] },
        },
      },
    )
    .build();

  const partsOpen = start(
    "guild/story-12-withdraw-is-refused-on-a-split-parent-with-open-parts",
    "Story 12: a split parent with an open part cannot be withdrawn, the part keeps running and no PR close is requested",
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: { ...LARGE_DESIGN, changeKind: "same-shape" } },
      {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds_cheap", cheapSeat("$ds"))
    .answer(
      { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("split") },
      { expect: { states: { $o1: "splitting" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part one base refactor",
          doneWhen: "Part one merged and closed",
          after: [],
        },
      },
      { bind: { $p1: bindChild("outcome") }, expect: { states: { $p1: "designing" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          result: { ok: false },
          states: { $p1: "designing" },
          phases: { $o1: "open", $p1: "open" },
          trail: { scope: "all", absent: [requested] },
        },
      },
    )
    .build();

  const escalated = toBuilding(
    "guild/story-12-withdraw-from-a-pre-merge-escalation",
    "Story 12: withdrawing an outcome the lead stopped in building ends it and its open escalation, and requests the PR close",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: STOP },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawn" },
          phases: { $o1: "closed", $esc: "cancelled" },
          data: { $o1: { abandonedReason: REASON } },
          seatDebts: { $lead: [], $cos: [] },
          trail: { scope: "step", counts: [{ match: requested, equals: 1 }] },
        },
      },
    )
    .build();

  const keepsIndependentOrder = toBuilding(
    "guild/story-12-withdraw-from-building-keeps-an-independent-escalation-order",
    "Story 12: withdrawing a stopped outcome whose escalation ordered an independent outcome waits in withdrawing, cancels nothing and requests no PR close yet",
  )
    .bindSeat("$otherArchitect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: OTHER,
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: STOP },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: OTHER,
          title: "Independent seam outcome",
          doneWhen: "Seam lands cleanly",
          subtraction: "Remove workaround",
          decisions: [],
        },
      },
      {
        bind: { $independent: bindChildOn("$esc", "outcome") },
        expect: { states: { $independent: "designing" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: withdraw() },
      {
        expect: {
          states: { $o1: "withdrawing", $independent: "designing" },
          phases: { $o1: "open", $esc: "open", $independent: "open" },
          data: { $o1: { abandonedReason: REASON } },
          seatDebts: {
            $otherArchitect: [{ case: "$independent", shape: "outcome-design" }],
          },
          trail: { scope: "step", absent: [requested] },
        },
      },
    )
    .build();

  return [
    { fileName: "701-story-12-withdraw-from-building.scenario.json", scenario: building },
    { fileName: "702-story-12-user-withdraws-from-building.scenario.json", scenario: byUser },
    { fileName: "703-story-12-withdraw-from-proving.scenario.json", scenario: proving },
    { fileName: "704-story-12-withdraw-from-awaiting.scenario.json", scenario: awaiting },
    { fileName: "705-story-12-withdraw-from-consulting.scenario.json", scenario: consulting },
    { fileName: "706-story-12-withdraw-from-reading.scenario.json", scenario: reading },
    { fileName: "707-story-12-withdraw-from-merging.scenario.json", scenario: merging },
    { fileName: "708-story-12-withdraw-from-ci-failed.scenario.json", scenario: ciFailed },
    {
      fileName: "709-story-12-withdraw-refused-after-merge-request.scenario.json",
      scenario: afterMergeRequest,
    },
    { fileName: "710-story-12-withdraw-from-splitting.scenario.json", scenario: splitting },
    {
      fileName: "711-story-12-withdraw-refused-on-split-parent-with-parts.scenario.json",
      scenario: partsOpen,
    },
    { fileName: "712-story-12-withdraw-from-escalated.scenario.json", scenario: escalated },
    {
      fileName: "713-story-12-withdraw-keeps-independent-escalation-order.scenario.json",
      scenario: keepsIndependentOrder,
    },
  ];
}
