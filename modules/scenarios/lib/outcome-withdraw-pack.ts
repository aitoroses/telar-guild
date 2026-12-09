import {
  DESIGN_SIZE_EVIDENCE,
  FINDING,
  LARGE_DESIGN,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  cheapSeat,
  driveToBuilding,
  driveToReading,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Scenarios for native outcome withdrawal (ADR 0111, amending ADR 0107):
// 1. Withdrawing an outcome from designing cancels an open consult in asked (and clears all debts),
//    and neither chief-of-staff nor user owes a waiting debt before withdrawal.
// 2. User withdrawing a shaped outcome with a waiting escalation cancels the escalation and
//    unblocks a builder waiting on the withdrawn outcome via telar generic wait.
// 3. Withdrawing a shaped outcome whose escalation ordered an independent outcome under the
//    enclosing conversation (openChild.under) cancels the outcome and its escalation immediately,
//    unblocks waiters, and keeps the independent outcome open under the conversation.
// 4. Unstubbed PR closure closes Built-head open unmerged PRs while leaving merged and unrelated
//    PRs untouched, and parts-open refuses withdraw with WITHDRAW_NOT_ALLOWED_IN_STATE.

const cfg = outcomeConfig([{ id: "beta" }, { id: "alpha" }]);
const PROJECT = "beta";
const OTHER_PROJECT = "alpha";
const SLUG = "team/beta-svc";
const CLOSE_ACTION = "guild/action/github-close-outcome-prs/1";
const REASON = "Work superseded before merge";
const ASK = {
  _tag: "Ask",
  questions: [
    {
      id: "q1",
      prompt: "Keep old flag or drop it?",
      options: [{ label: "Drop it", detail: "Remove the superseded flag" }],
      multiSelect: false,
    },
  ],
} as const;

const net = (method: "GET" | "PATCH", path: string, body: unknown, status = 200) =>
  ({ scheme: "https", authority: "api.github.com", method, path, status, body }) as const;

export function buildOutcomeWithdrawScenarios(): readonly NamedScenarioFile[] {
  const endsOpenConsult = driveToBuilding({
    id: "guild/story-12-outcome-withdraw-ends-open-consult",
    title:
      "Story 12: withdrawing an outcome from designing cancels an open asked consult child and opens no waiting debt for chief-of-staff or user",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
  })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$builder", payload: ASK },
      {
        bind: { $c1: bindChild("consult") },
        expect: { states: { $o1: "consulting", $c1: "asked" } },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: { _tag: "Withdraw", resolution: "Settled locally, leaving consult open" },
      },
      { expect: { states: { $o1: "building", $c1: "asked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Stop", question: "Revisit design" } },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "escalated", $esc: "talking" } },
      },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Redesign first" } },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraDesignReopen", findings: [FINDING] },
      },
      {
        expect: {
          states: { $o1: "designing", $c1: "asked" },
          seatDebts: { $cos: [], $user: [] },
        },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled", $c1: "cancelled" },
          debts: { $o1: {}, $c1: {} },
          seatDebts: { $architect: [], $cos: [], $user: [] },
          trail: { scope: "all", contains: [{ kind: "case-withdrawn", case: "$o1" }] },
        },
      },
    )
    .build();

  const endsWaitingEscalationAndUnblocksWait = storyScenario({
    id: scenarioId("guild/story-12-outcome-withdraw-ends-waiting-escalation-and-unblocks-wait"),
    title:
      "Story 12: User withdrawing a shaped outcome cancels its waiting escalation and unblocks a builder waiting on the withdrawn outcome",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Target outcome to withdraw",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Waiting outcome",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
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
    .bindSeat("$builder2", { binding: "case", case: "$o2", role: "builder" })
    .wait(
      {
        case: "$o2",
        seat: "$builder2",
        targets: [{ kind: "case", case: "$o1" }],
        reason: "Wait for the target outcome to settle",
      },
      {
        expect: {
          states: { $o2: "building" },
          trail: { contains: [{ kind: "case-wait-recorded", case: "$o2" }] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Hold until sibling finishes",
          doneWhen: "Chief of staff decides",
          area: PROJECT,
          question: "Should we proceed?",
        },
      },
      {
        bind: { $esc: bindChildOn("$o1", "escalation") },
        expect: { states: { $o1: "shaped", $esc: "talking" } },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$user", reason: REASON },
      {
        expect: {
          states: { $o2: "building" },
          phases: { $o1: "cancelled", $esc: "cancelled" },
          debts: { $o1: {}, $esc: {} },
          trail: { contains: [{ kind: "case-wait-cleared", case: "$o2" }] },
          seatDebts: {
            $builder2: [{ case: "$o2", shape: "outcome-build-result" }],
            $cos: [],
            $user: [],
          },
        },
      },
    )
    .build();

  const preservesIndependentEscalationOrder = storyScenario({
    id: scenarioId("guild/story-12-outcome-withdraw-preserves-independent-escalation-order"),
    title:
      "Story 12: withdrawing a shaped outcome whose escalation ordered an independent outcome under the conversation cancels the outcome and escalation immediately while keeping the independent outcome open",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$conv", {
      protocol: "conversation",
      data: {
        kind: "subject",
        title: "Escalation topic",
        doneWhen: "Topic settled",
        area: PROJECT,
        notes: [],
      },
    })
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Waiting outcome",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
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
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$conv",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: PROJECT,
          title: "Target outcome with escalation order",
          doneWhen: "Checks green",
          subtraction: "Remove old path",
          decisions: [],
        },
      },
      {
        bind: { $o1: bindChildOn("$conv", "outcome") },
        expect: { states: { $o1: "designing" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
      { expect: { states: { $o1: "shaped" } } },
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
    .bindSeat("$builder2", { binding: "case", case: "$o2", role: "builder" })
    .wait(
      {
        case: "$o2",
        seat: "$builder2",
        targets: [{ kind: "case", case: "$o1" }],
        reason: "Wait for the target outcome to settle",
      },
      {
        expect: {
          states: { $o2: "building" },
          trail: { contains: [{ kind: "case-wait-recorded", case: "$o2" }] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Needs prerequisite seam first",
          doneWhen: "Chief of staff decides",
          area: PROJECT,
          question: "Should we order a separate seam outcome?",
        },
      },
      {
        bind: { $esc: bindChildOn("$o1", "escalation") },
        expect: { states: { $o1: "shaped", $esc: "talking" } },
      },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: {
          _tag: "Order",
          project: OTHER_PROJECT,
          title: "Independent seam outcome",
          doneWhen: "Seam lands cleanly",
          subtraction: "Remove workaround",
          decisions: [],
        },
      },
      {
        bind: { $independent: bindChildOn("$conv", "outcome") },
        expect: {
          states: { $o1: "shaped", $esc: "talking", $independent: "designing" },
          phases: { $independent: "open" },
        },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$user", reason: REASON },
      {
        expect: {
          states: { $independent: "designing", $o2: "building" },
          phases: { $o1: "cancelled", $esc: "cancelled", $independent: "open", $conv: "open" },
          debts: { $o1: {}, $esc: {} },
          trail: { contains: [{ kind: "case-wait-cleared", case: "$o2" }] },
          seatDebts: {
            $lead: [],
            $builder2: [{ case: "$o2", shape: "outcome-build-result" }],
            $otherArchitect: [{ case: "$independent", shape: "outcome-design" }],
            $cos: [],
            $user: [],
          },
        },
      },
    )
    .build();

  const headSha = "deadbeef0123456789abcdef0123456789abcdef";
  const prFile = {
    sha: "f".repeat(40),
    filename: "modules/world/a.ts",
    status: "modified",
    additions: 70,
    deletions: 30,
    changes: 100,
  };
  const pr51 = {
    number: 51,
    state: "open",
    merged_at: null,
    merge_commit_sha: null,
    html_url: `https://github.com/${SLUG}/pull/51`,
    head: { sha: headSha, ref: "feature/built-work" },
    base: { ref: "main", sha: "0".repeat(40) },
  };
  const notFound = { message: "Not Found" };
  const closePrsAndRefusePartsOpen = driveToReading({
    id: "guild/story-12-outcome-withdraw-closes-open-pr-leaves-merged-and-unrelated",
    title:
      "Story 12: withdrawing from reading runs github-close-outcome-prs unstubbed, closes open unmerged PRs by Built head, and ignores merged and unrelated PRs",
    stories: ["story-12"],
    config: cfg,
    project: PROJECT,
    head: headSha,
    prodSizeObserved: true,
  })
    .world({
      network: [
        net("GET", `/repos/${SLUG}/commits/${headSha}/pulls?per_page=100&page=1`, [pr51]),
        net("GET", `/repos/${SLUG}/commits/${headSha}/pulls`, [pr51]),
        net("GET", `/repos/${SLUG}/pulls/51/files?per_page=100&page=1`, [prFile]),
        net("GET", `/repos/${SLUG}/pulls/51/files?per_page=100&page=2`, []),
        net("GET", `/repos/${SLUG}/pulls/51/files`, [prFile]),
        net("GET", `/repos/${SLUG}/contents/.gitattributes?ref=${headSha}`, notFound, 404),
        net("GET", `/repos/${SLUG}/contents/modules/.gitattributes?ref=${headSha}`, notFound, 404),
        net(
          "GET",
          `/repos/${SLUG}/contents/modules/world/.gitattributes?ref=${headSha}`,
          notFound,
          404,
        ),
        net("GET", `/repos/${SLUG}/pulls`, [
          pr51,
          {
            number: 52,
            state: "open",
            merged_at: "2026-01-01T00:00:00Z",
            head: { sha: headSha, ref: "feature/already-merged" },
          },
          {
            number: 53,
            state: "open",
            merged_at: null,
            head: { sha: "0000000000000000000000000000000000000000", ref: "feature/unrelated" },
          },
        ]),
        net("PATCH", `/repos/${SLUG}/pulls/51`, { number: 51, state: "closed" }),
      ],
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          phases: { $o1: "cancelled", $r_rev: "cancelled" },
          trail: {
            scope: "all",
            contains: [
              { kind: "case-withdrawn", case: "$o1" },
              { kind: "action-completed", action: CLOSE_ACTION, ok: true },
            ],
          },
        },
      },
    )
    .build();

  const refusedFromPartsOpen = storyScenario({
    id: scenarioId("guild/story-12-outcome-withdraw-refused-from-parts-open"),
    title:
      "Story 12: a split parent outcome in parts-open refuses withdraw with WITHDRAW_NOT_ALLOWED_IN_STATE and keeps AbandonParts",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", {
      protocol: "outcome",
      scope: PROJECT,
      data: {
        project: PROJECT,
        title: "Large split parent",
        doneWhen: "Parts land",
        subtraction: "Remove monolith",
      },
    })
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
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part one",
          doneWhen: "Part one merged",
          after: [],
        },
      },
      {
        bind: { $p1: bindChild("outcome") },
        expect: { states: { $o1: "parts-open", $p1: "designing" } },
      },
    )
    .withdraw(
      { case: "$o1", seat: "$cos", reason: REASON },
      {
        expect: {
          result: { ok: false, code: "WITHDRAW_NOT_ALLOWED_IN_STATE" },
          states: { $o1: "parts-open", $p1: "designing" },
          phases: { $o1: "open", $p1: "open" },
        },
      },
    )
    .build();

  return [
    {
      fileName: "outcome-withdraw-ends-open-consult.scenario.json",
      scenario: endsOpenConsult,
    },
    {
      fileName: "outcome-withdraw-ends-waiting-escalation-and-unblocks-wait.scenario.json",
      scenario: endsWaitingEscalationAndUnblocksWait,
    },
    {
      fileName: "outcome-withdraw-preserves-independent-escalation-order.scenario.json",
      scenario: preservesIndependentEscalationOrder,
    },
    {
      fileName: "outcome-withdraw-closes-open-pr-leaves-merged-and-unrelated.scenario.json",
      scenario: closePrsAndRefusePartsOpen,
    },
    {
      fileName: "outcome-withdraw-refused-from-parts-open.scenario.json",
      scenario: refusedFromPartsOpen,
    },
  ];
}
