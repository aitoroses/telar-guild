import {
  DESIGN_SIZE_EVIDENCE,
  LARGE_DESIGN,
  SMALL_DESIGN,
  bindChild,
  cheapSeat,
  driveToMerging,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof scenarios for withdrawing outcomes via telar's built-in protocol withdraw:
// chief-of-staff withdraws from designing, ordered, and shaped (unblocking waiters and cancelling
// open escalations), and post-merge states refuse withdraw with WITHDRAW_NOT_ALLOWED_IN_STATE.

const cfg = outcomeConfig([{ id: "beta" }]);
const PROJECT = "beta";
const REASON = "Ordered from a misreading, nobody wants this work";
const withdrawn = <C extends string>(c: C) => ({ kind: "case-withdrawn", case: c }) as const;
const outcomeData = (title: string, extra: Record<string, unknown> = {}) => ({
  project: PROJECT,
  title,
  doneWhen: "Checks green and observed",
  subtraction: "Remove superseded code path",
  ...extra,
});

const base = (id: string, title: string, stories: readonly [string, ...string[]]) => {
  const [s0, ...sRest] = stories.map(storyId);
  if (s0 === undefined) throw new Error(`${id}: no stories`);
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [s0, ...sRest],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      { protocol: "outcome", scope: PROJECT, data: outcomeData("Outcome ordered by mistake") },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" });
};

const split = (title: string, after: readonly string[]) =>
  ({
    _tag: "SplitPart",
    decisions: [],
    title,
    doneWhen: `${title} merged and closed`,
    after,
  }) as const;

/** $p1 is designing and $p2 is held in ordered until $p1 ends. */
const withHeldPart = (id: string, title: string, stories: readonly [string, ...string[]]) =>
  base(id, title, stories)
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
    );

export function buildOutcomeWithdrawProofScenarios(): readonly NamedScenarioFile[] {
  const fromDesigning = base(
    "guild/story-12-withdraw-from-designing-clears-the-architect-debt",
    "Story 12: the chief of staff withdraws an outcome from designing with a reason, the case ends cancelled and the architect debt is gone",
    ["story-12"],
  )
    .withdraw(
      { case: "$o1", seat: "$architect", reason: REASON },
      { expect: { result: { ok: false }, states: { $o1: "designing" } } },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled" },
          debts: { $o1: {} },
          seatDebts: { $architect: [] },
          trail: { scope: "all", contains: [withdrawn("$o1")] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { result: { ok: false }, phases: { $o1: "cancelled" } } },
    )
    .build();

  const fromOrdered = withHeldPart(
    "guild/story-23-withdraw-from-ordered-ends-the-held-part",
    "Story 23: the chief of staff withdraws an outcome held in ordered behind an unfinished prerequisite and it ends cancelled without a design",
    ["story-23"],
  )
    .withdraw(
      { case: "$p2", seat: "$cos", reason: REASON },
      {
        expect: {
          states: { $p1: "designing" },
          phases: { $p1: "open", $p2: "cancelled" },
          trail: { scope: "all", contains: [withdrawn("$p2")] },
        },
      },
    )
    .build();

  const unblocksWaiter = withHeldPart(
    "guild/story-23-withdrawn-prerequisite-unblocks-the-waiting-outcome",
    "Story 23: a withdrawn prerequisite counts as ended, so the outcome waiting on it in ordered moves to designing",
    ["story-23"],
  )
    .withdraw(
      { case: "$p1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $p1: "cancelled", $p2: "open" },
          states: { $p2: "designing" },
          trail: { scope: "all", contains: [withdrawn("$p1")] },
        },
      },
    )
    .build();

  const fromShaped = base(
    "guild/story-12-withdraw-from-shaped-ends-its-open-escalation",
    "Story 12: withdrawing a shaped outcome that has an open escalation ends both and leaves no debt on the lead or the chief of staff",
    ["story-12"],
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Is this order wanted",
          doneWhen: "The chief of staff says whether to proceed",
          area: PROJECT,
          question: "The order may have been a misreading",
        },
      },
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

  const refusedPostMerge = driveToMerging({
    id: "guild/story-12-withdraw-is-refused-post-merge",
    title:
      "Story 12: once merge is requested and on main-checking, withdraw is refused with WITHDRAW_NOT_ALLOWED_IN_STATE",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
    head: "head-post-merge-1",
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "beta-svc", head: "head-post-merge-1", after: "", at: "head" },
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
          result: { ok: false, code: "WITHDRAW_NOT_ALLOWED_IN_STATE" },
          states: { $o1: "merge-requested" },
          phases: { $o1: "open" },
        },
      },
    )
    .worldEvent({
      kind: "check",
      check: "github.merged",
      args: { repo: "beta-svc", head: "head-post-merge-1" },
      ok: true,
    })
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          result: { ok: false, code: "WITHDRAW_NOT_ALLOWED_IN_STATE" },
          states: { $o1: "main-checking" },
          phases: { $o1: "open" },
        },
      },
    )
    .build();

  return [
    { fileName: "601-story-12-withdraw-from-designing.scenario.json", scenario: fromDesigning },
    { fileName: "602-story-23-withdraw-from-ordered.scenario.json", scenario: fromOrdered },
    { fileName: "603-story-23-withdraw-unblocks-waiter.scenario.json", scenario: unblocksWaiter },
    { fileName: "604-story-12-withdraw-from-shaped.scenario.json", scenario: fromShaped },
    {
      fileName: "605-story-12-withdraw-refused-post-merge.scenario.json",
      scenario: refusedPostMerge,
    },
  ];
}
