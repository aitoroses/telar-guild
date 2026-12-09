import { testConfig, testConfigInput } from "../../config/index.ts";
import {
  DESIGN_SIZE_EVIDENCE,
  LARGE_DESIGN,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  cheapSeat,
  driveToBuilding,
  driveToMerging,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "guild on the ideal experience, part 2: withdraw from every pre-merge state,
// closing its PRs unmerged", written from its doneWhen, invariants and outOfScope alone. One
// chief-of-staff withdraw ends an outcome from every non-final pre-merge state (ordered,
// designing, shaped, going, building, reading, merging), cancels its open children, frees its
// build slot, and keeps an independent outcome the chief of staff ordered inside its escalation
// open under the conversation. The action guild/action/github-close-outcome-prs/1 closes the
// outcome's open pull requests, found by the head the builder reported, and touches no other pull
// request. Post-merge states and an escalated outcome refuse the withdraw.

const CLOSE_ACTION = "guild/action/github-close-outcome-prs/1";
const cfg = outcomeConfig([{ id: "beta" }, { id: "alpha" }]);
const PROJECT = "beta";
const OTHER_PROJECT = "alpha";
const SLUG = "team/beta-svc";
const HEAD = "head-w1";
const REASON = "Ordered by mistake, nobody wants this work";
const STORIES = ["story-12", "story-23"] as const;

type Rec = Readonly<Record<string, unknown>>;

// ---- fake GitHub: one PR of the outcome, one unrelated PR that must be left open ---------------

const MINE = 31;
const OTHERS = 32;
const pull = (number: number, sha: string, ref: string) => ({
  number,
  state: "open",
  merged_at: null,
  merge_commit_sha: null,
  html_url: `https://github.com/${SLUG}/pull/${number}`,
  head: { sha, ref },
  base: { ref: "main", sha: "0".repeat(40) },
});
const net = (method: "GET" | "PATCH", path: string, body: unknown, status = 200) =>
  ({ scheme: "https", authority: "api.github.com", method, path, status, body }) as const;
const prFile = {
  sha: "f".repeat(40),
  filename: "modules/world/a.ts",
  status: "modified",
  additions: 70,
  deletions: 30,
  changes: 100,
};
const notFound = { message: "Not Found" };
const fakeGithub = [
  // What the production-size observer reads before the reading opens.
  net("GET", `/repos/${SLUG}/commits/${HEAD}/pulls?per_page=100&page=1`, [pull(MINE, HEAD, "f")]),
  net("GET", `/repos/${SLUG}/commits/${HEAD}/pulls`, [pull(MINE, HEAD, "f")]),
  net("GET", `/repos/${SLUG}/pulls/${MINE}/files?per_page=100&page=1`, [prFile]),
  net("GET", `/repos/${SLUG}/pulls/${MINE}/files?per_page=100&page=2`, []),
  net("GET", `/repos/${SLUG}/pulls/${MINE}/files`, [prFile]),
  net("GET", `/repos/${SLUG}/contents/.gitattributes?ref=${HEAD}`, notFound, 404),
  net("GET", `/repos/${SLUG}/contents/modules/.gitattributes?ref=${HEAD}`, notFound, 404),
  net("GET", `/repos/${SLUG}/contents/modules/world/.gitattributes?ref=${HEAD}`, notFound, 404),
  net("GET", `/repos/${SLUG}/pulls`, [
    pull(MINE, HEAD, "feature/withdrawn-outcome"),
    pull(OTHERS, "other-head-sha", "feature/unrelated"),
  ]),
  // Only the outcome's own pull request can be closed: a PATCH of any other has no stub and fails.
  net("PATCH", `/repos/${SLUG}/pulls/${MINE}`, { ...pull(MINE, HEAD, "x"), state: "closed" }),
] as const;

const requested = { kind: "action-requested", action: CLOSE_ACTION } as const;
const closedOk = { kind: "action-completed", action: CLOSE_ACTION, ok: true } as const;
const withdrawn = <C extends string>(c: C) => ({ kind: "case-withdrawn", case: c }) as const;

const outcomeData = (title: string): Rec => ({
  project: PROJECT,
  title,
  doneWhen: "Checks green and observed",
  subtraction: "Remove superseded code path",
});
const topic = (title: string) => ({
  protocol: "conversation",
  data: { kind: "subject", title, doneWhen: `${title} settled`, area: PROJECT, notes: [] },
});
const order = (project: string, title: string) =>
  ({
    _tag: "Order",
    decisions: [],
    project,
    title,
    doneWhen: "Checks green and observed",
    subtraction: "Remove superseded code path",
  }) as const;
const ESCALATE = {
  _tag: "LeadEscalation",
  title: "Is this order wanted",
  doneWhen: "The chief of staff says whether to proceed",
  area: PROJECT,
  question: "The order may have been a misreading",
} as const;
const split = (title: string, after: readonly string[]) =>
  ({
    _tag: "SplitPart",
    decisions: [],
    title,
    doneWhen: `${title} merged and closed`,
    after,
  }) as const;

const start = (id: string, title: string, config = cfg) => {
  const [s0, ...rest] = STORIES.map(storyId);
  if (s0 === undefined) throw new Error(`${id}: no stories`);
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [s0, ...rest],
    origin: { kind: "compiled-from-config", config },
  }).world({ clockStart: "2026-01-01T00:00:00Z" });
};

export function buildOutcomeWithdrawAllStatesProofScenarios(): readonly NamedScenarioFile[] {
  const fromReading = driveToReading({
    id: "guild/story-12-withdraw-from-reading-closes-its-open-pr-and-readings",
    title:
      "Story 12: withdrawing an outcome in reading ends it and its reading, closes its open PR unmerged through the close action, and leaves an unrelated PR alone",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
    head: HEAD,
    prodSizeObserved: true,
  })
    .world({ network: fakeGithub })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled", $r_rev: "cancelled" },
          seatDebts: { $lead: [], $builder: [] },
          trail: { scope: "all", contains: [withdrawn("$o1"), closedOk] },
        },
      },
    )
    .build();

  const fromMerging = driveToMerging({
    id: "guild/story-12-withdraw-from-merging-asks-the-close-action-to-run",
    title:
      "Story 12: withdrawing an accepted outcome waiting in merging ends it and asks the close action to run",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
    head: HEAD,
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled" },
          seatDebts: { $lead: [] },
          trail: { scope: "all", contains: [withdrawn("$o1"), requested] },
        },
      },
    )
    .build();

  const fromBuilding = driveToBuilding({
    id: "guild/story-12-withdraw-from-building-ends-it-and-its-open-consult",
    title:
      "Story 12: withdrawing an outcome in building ends it and the consult it has open, and the builder owes nothing",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Ask",
          questions: [
            {
              id: "q1",
              prompt: "Keep the old flag or drop it?",
              options: [{ label: "Drop it", detail: "Remove the superseded flag" }],
              multiSelect: false,
            },
          ],
        },
      },
      {
        bind: { $c1: bindChild("consult") },
        expect: { states: { $o1: "consulting", $c1: "asked" } },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled", $c1: "cancelled" },
          seatDebts: { $lead: [], $builder: [], $architect: [] },
          trail: { scope: "all", contains: [withdrawn("$o1")] },
        },
      },
    )
    .build();

  const fromDesigning = start(
    "guild/story-12-withdraw-from-designing-ends-the-outcome",
    "Story 12: withdrawing an outcome in designing ends it with the reason recorded, and the architect debt disappears",
  )
    .open("$o1", { protocol: "outcome", scope: PROJECT, data: outcomeData("Ordered by mistake") })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled" },
          seatDebts: { $architect: [] },
          trail: { scope: "all", contains: [withdrawn("$o1")] },
        },
      },
    )
    .build();

  const fromOrdered = start(
    "guild/story-23-withdraw-from-ordered-ends-the-held-outcome",
    "Story 23: withdrawing an outcome held in ordered behind an unfinished prerequisite ends it without a design",
  )
    .open("$o1", { protocol: "outcome", scope: PROJECT, data: outcomeData("Large outcome") })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: { _tag: "Design", ...LARGE_DESIGN, changeKind: "same-shape" },
      },
      {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds_cheap", cheapSeat("$ds"))
    .answer(
      { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("split", DESIGN_SIZE_EVIDENCE) },
      { expect: { states: { $o1: "splitting" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: split("Part one base refactor", []) },
      { bind: { $p1: bindChild("outcome") }, expect: { states: { $p1: "designing" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: split("Part two follow-up", ["$p1"]) },
      {
        bind: { $p2: bindChild("outcome") },
        expect: { states: { $p1: "designing", $p2: "ordered" } },
      },
    )
    .withdraw(
      { case: "$p2", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $p1: "open", $p2: "cancelled" },
          trail: { scope: "all", contains: [withdrawn("$p2")] },
        },
      },
    )
    .build();

  const fromShaped = start(
    "guild/story-12-withdraw-from-shaped-ends-its-escalation-and-leaves-no-debt",
    "Story 12: withdrawing a shaped outcome that has an open escalation ends both and leaves no debt on the lead or the architect",
  )
    .open("$o1", { protocol: "outcome", scope: PROJECT, data: outcomeData("Ordered by mistake") })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: ESCALATE },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "shaped", $esc: "talking" } },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled", $esc: "cancelled" },
          seatDebts: { $lead: [], $architect: [] },
          trail: { scope: "all", contains: [withdrawn("$o1")] },
        },
      },
    )
    .build();

  const keepsIndependentOrder = start(
    "guild/story-12-withdraw-keeps-an-independent-outcome-ordered-inside-the-escalation",
    "Story 12: withdrawing a shaped outcome ends its escalation but keeps open the independent outcome the chief of staff ordered inside that escalation",
  )
    .open("$c1", topic("Misread order"))
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$otherArchitect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: OTHER_PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$c1", seat: "$cos", payload: order(PROJECT, "Outcome ordered by mistake") },
      {
        bind: { $o1: bindChildOn("$c1", "outcome") },
        expect: { states: { $o1: "designing" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: ESCALATE },
      {
        bind: { $esc: bindChildOn("$o1", "escalation") },
        expect: { states: { $o1: "shaped", $esc: "talking" } },
      },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: order(OTHER_PROJECT, "Independent seam outcome") },
      {
        bind: { $independent: bindChildOn("$c1", "outcome") },
        expect: { states: { $independent: "designing" }, phases: { $independent: "open" } },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          states: { $independent: "designing" },
          phases: { $o1: "cancelled", $esc: "cancelled", $independent: "open", $c1: "open" },
          seatDebts: {
            $lead: [],
            $architect: [],
            $otherArchitect: [{ case: "$independent", shape: "outcome-design" }],
          },
          trail: { scope: "all", contains: [withdrawn("$o1")] },
        },
      },
    )
    .build();

  const slotInput = testConfigInput();
  const slotCfg = testConfig({ ...slotInput, slots: { build: 1 } });
  const slotProject = slotInput.projects[0]?.id ?? "alpha";
  const design = { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" } as const;
  const go = { _tag: "Go", decisions: [] } as const;
  const slotOutcome = (n: number) => ({
    protocol: "outcome",
    scope: slotProject,
    data: {
      project: slotProject,
      title: `Outcome ${n}`,
      doneWhen: "Checks green and observed",
      subtraction: "Remove superseded code path",
    },
  });
  const freesBuildSlot = start(
    "guild/story-12-withdraw-frees-the-build-slot-from-going-and-building",
    "Story 12: with one build slot, withdrawing an outcome waiting in going leaves the builder alone and withdrawing the building outcome frees the slot for the next one",
    slotCfg,
  )
    .open("$o1", slotOutcome(1))
    .open("$o2", slotOutcome(2))
    .open("$o3", slotOutcome(3))
    .bindSeat("$lead", {
      binding: "field",
      role: "lead",
      field: "project",
      value: slotProject,
    })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: slotProject,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer({ case: "$o1", seat: "$architect", payload: design })
    .answer({ case: "$o2", seat: "$architect", payload: design })
    .answer({ case: "$o3", seat: "$architect", payload: design })
    .answer(
      { case: "$o1", seat: "$lead", payload: go },
      { expect: { states: { $o1: "building" } } },
    )
    .answer({ case: "$o2", seat: "$lead", payload: go }, { expect: { states: { $o2: "going" } } })
    .answer({ case: "$o3", seat: "$lead", payload: go }, { expect: { states: { $o3: "going" } } })
    .withdraw(
      { case: "$o2", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o2: "cancelled", $o1: "open", $o3: "open" },
          states: { $o1: "building", $o3: "going" },
        },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled", $o3: "open" },
          states: { $o3: "building" },
        },
      },
    )
    .build();

  const refusedAfterMerge = driveToMerging({
    id: "guild/story-12-withdraw-is-refused-once-a-merge-is-requested",
    title:
      "Story 12: after the lead records Merge the outcome can no longer be withdrawn, and its pull request is left open",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
    head: HEAD,
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "beta-svc", head: HEAD, after: "", at: "head" },
      ok: true,
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "merge-requested" },
          phases: { $o1: "open" },
          trail: { scope: "all", absent: [withdrawn("$o1"), closedOk] },
        },
      },
    )
    .build();

  const refusedWhenEscalated = driveToBuilding({
    id: "guild/story-12-withdraw-is-refused-from-escalated",
    title:
      "Story 12: an escalated outcome cannot be withdrawn, it keeps its escalation path through the chief of staff",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Stop", question: "Is this still wanted" } },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "escalated" },
          phases: { $o1: "open", $esc: "open" },
        },
      },
    )
    .build();

  return [
    { fileName: "outcome-withdraw-from-reading.scenario.json", scenario: fromReading },
    { fileName: "outcome-withdraw-from-merging.scenario.json", scenario: fromMerging },
    { fileName: "outcome-withdraw-from-building.scenario.json", scenario: fromBuilding },
    { fileName: "outcome-withdraw-from-designing.scenario.json", scenario: fromDesigning },
    { fileName: "outcome-withdraw-from-ordered.scenario.json", scenario: fromOrdered },
    { fileName: "outcome-withdraw-from-shaped.scenario.json", scenario: fromShaped },
    {
      fileName: "outcome-withdraw-keeps-independent-order.scenario.json",
      scenario: keepsIndependentOrder,
    },
    { fileName: "outcome-withdraw-frees-build-slot.scenario.json", scenario: freesBuildSlot },
    { fileName: "outcome-withdraw-refused-after-merge.scenario.json", scenario: refusedAfterMerge },
    {
      fileName: "outcome-withdraw-refused-when-escalated.scenario.json",
      scenario: refusedWhenEscalated,
    },
  ];
}
