import type { TelarScenarioV1 } from "telar/scenario";
import {
  DESIGN_SIZE_EVIDENCE,
  FINDING,
  LARGE_DESIGN,
  PROOF_ANSWER,
  READY_BREAK,
  READY_BREAK_FIXED,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  cheapSeat,
  driveOutcome,
  driveToBuilding,
  driveToFullReading,
  judgeAnswer,
  prodSizeOk,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";

import { SCHEMA_DECISION, WIRING_DECISION, startDesignSplit } from "./outcome-split-helpers.ts";

export function buildOutcomeSplitRecheckScenarios(
  cfg: Parameters<typeof driveToBuilding>[0]["config"],
): Readonly<
  Record<
    | "splitPartAfterOrdering"
    | "orderedChildInvalidAfterRecovery"
    | "approvedDesignSizeReopen"
    | "splitPartSkipsRecursiveSize"
    | "selectiveRecheckOnReopen"
    | "leadDecide",
    TelarScenarioV1
  >
> {
  const splitPartAfterP1 = startDesignSplit(
    "guild/story-23-split-part-after-ordering",
    "Story 23: SplitPart after holds dependent part in ordered with zero debts until prerequisite closes",
    ["story-23"],
    cfg,
    "beta",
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
      {
        bind: { $p1: bindChild("outcome") },
        expect: { states: { $o1: "parts-open", $p1: "designing" } },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part two follow-up on same files",
          doneWhen: "Part two merged and closed",
          after: ["$p1"],
        },
      },
      {
        bind: { $p2: bindChild("outcome") },
        expect: {
          states: { $o1: "parts-open", $p1: "designing", $p2: "ordered" },
          debts: { $p2: {} },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      {
        expect: {
          states: { $o1: "waiting-parts", $p2: "ordered" },
          debts: { $p2: {} },
        },
      },
    );

  const splitPartAfterP1Closing = driveOutcome(splitPartAfterP1, {
    case: "$p1",
    lead: "$lead",
    prefix: "p1",
    project: "beta",
    head: "head-after-p1",
    from: "designing",
    to: "closing",
    prune: "Removed part one legacy",
  }).answer(
    { case: "$p1", seat: "$lead", payload: { _tag: "Close", prune: "Removed part one legacy" } },
    { expect: { states: { $p1: "closed", $p2: "designing" } } },
  );

  const splitPartAfterOrdering = driveOutcome(splitPartAfterP1Closing, {
    case: "$p2",
    lead: "$lead",
    prefix: "p2",
    project: "beta",
    head: "head-after-p2",
    from: "designing",
    to: "closed",
    prune: "Removed part two legacy",
  })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Close", prune: "Ordered split parts closed" },
      },
      { expect: { states: { $o1: "closed" } } },
    )
    .build();

  const orderedChildInvalidAfterRecovery = startDesignSplit(
    "guild/story-23-ordered-child-invalid-after-recovery",
    "Story 23: SplitPart naming parent in after deadlocks ordered until lead abandons the child, unblocking parent AbandonParts",
    ["story-23"],
    cfg,
    "beta",
  )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Deadlocked child referencing parent",
          doneWhen: "Never starts because after names parent",
          after: ["$o1"],
        },
      },
      {
        bind: { $p1: bindChild("outcome") },
        expect: {
          states: { $o1: "parts-open", $p1: "ordered" },
          debts: { $p1: {} },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts", $p1: "ordered" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Blocked while ordered child is still open" },
      },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "waiting-parts", $p1: "ordered" },
        },
      },
    )
    .answer(
      {
        case: "$p1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Invalid after ref named parent case" },
      },
      {
        expect: {
          states: { $p1: "abandoned", $o1: "waiting-parts" },
          data: { $p1: { abandonedReason: "Invalid after ref named parent case" } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "AbandonParts", reason: "Deadlocked split child abandoned" },
      },
      {
        expect: {
          states: { $o1: "abandoned" },
          data: { $o1: { abandonedReason: "Deadlocked split child abandoned" } },
        },
      },
    )
    .build();

  const approvedDesignSizeReopen = storyScenario({
    id: scenarioId("guild/story-16-approved-design-size-reopen"),
    title:
      "Story 16: settled-one design-size is remembered across ReopenDesign unless estimatedLines grows past approvedDesignSize",
    stories: [storyId("story-16")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "full-two",
        data: {
          project: "full-two",
          title: "Large design reopen stability",
          doneWhen: "Approved size persists unless design grows",
          subtraction: "Remove old wire parser",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "full-two" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "full-two",
    })
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          plan: [
            { title: "Slice 1", estLines: 800 },
            { title: "Slice 2", estLines: 700 },
          ],
          estimatedLines: 1500,
        },
      },
      {
        bind: { $ds1: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds1_cheap", cheapSeat("$ds1"))
    .answer(
      { case: "$ds1", seat: "$ds1_cheap", payload: judgeAnswer("one", DESIGN_SIZE_EVIDENCE) },
      {
        expect: {
          states: { $ds1: "settled-one", $o1: "shaped" },
          data: { $o1: { approvedDesignSize: 1500 } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          summary: "Revised design staying within approved 1500 lines",
          plan: [
            { title: "Slice 1", estLines: 800 },
            { title: "Slice 2", estLines: 700 },
          ],
          estimatedLines: 1500,
        },
      },
      {
        expect: {
          states: { $o1: "shaped" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "design-size" }, equals: 1 }],
          },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", decisions: [], findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          summary: "Expanded design strictly above approved 1500 lines",
          plan: [
            { title: "Slice 1", estLines: 900 },
            { title: "Slice 2", estLines: 900 },
          ],
          estimatedLines: 1800,
        },
      },
      {
        bind: { $ds2: bindChild("design-size") },
        expect: {
          states: { $o1: "design-size-judging" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "design-size" }, equals: 2 }],
          },
        },
      },
    )
    .bindSeat("$ds2_cheap", cheapSeat("$ds2"))
    .answer(
      { case: "$ds2", seat: "$ds2_cheap", payload: judgeAnswer("one", DESIGN_SIZE_EVIDENCE) },
      {
        expect: {
          states: { $ds2: "settled-one", $o1: "shaped" },
          data: { $o1: { approvedDesignSize: 1800 } },
        },
      },
    )
    .build();

  const splitPartSkipsRecursiveSize = startDesignSplit(
    "guild/story-23-split-part-skips-recursive-size-judgments",
    "Story 23: split child outcome (outcomeTier part) skips design-size-judging yet still checks result.prod-size before reading",
    ["story-23"],
    cfg,
    "beta",
  )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Flat child slice",
          doneWhen: "Slice shipped directly without recursive split",
          after: [],
        },
      },
      {
        bind: { $p1: bindChild("outcome") },
        expect: {
          states: { $o1: "parts-open", $p1: "designing" },
          data: { $p1: { outcomeTier: "part" } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts" } } },
    )
    .answer(
      {
        case: "$p1",
        seat: "$architect",
        payload: {
          _tag: "Design",
          ...LARGE_DESIGN,
          changeKind: "same-shape",
          estimatedLines: 1200,
        },
      },
      {
        expect: {
          states: { $p1: "shaped" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "design-size" }, equals: 1 }],
          },
        },
      },
    )
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $p1: "building" } } },
    )
    .bindSeat("$p1_builder", { binding: "case", role: "builder", case: "$p1" })
    .answer(
      { case: "$p1", seat: "$p1_builder", payload: buildResult("beta-svc", "head-p1-1200", 1200) },
      { expect: { states: { $p1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("beta-svc", "head-p1-1200", 1000, false), {
      expect: {
        states: { $p1: "size-refused" },
        trail: {
          scope: "all",
          counts: [
            { match: { kind: "case-opened", protocol: "design-size" }, equals: 1 },
            { match: { kind: "case-opened", protocol: "reading" }, equals: 0 },
          ],
        },
      },
    })
    .build();

  const selectiveRecheckOnReopen = driveToFullReading({
    id: "guild/story-21-selective-recheck-on-reopen",
    title:
      "Story 21: new-shape Round 1 opens 3 readings; Reopen recheck selects reviewer, verifier-and-reviewer, or full",
    stories: ["story-21"],
    config: cfg,
    project: "full-two",
    head: "head-r1",
  })
    .bindSeat("$arch1", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_arch", seat: "$arch1", payload: READY_SHAPE })
    .answer({ case: "$r_ver", seat: "$ver1", payload: READY_PROOF })
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" }, data: { $o1: { readingScope: "reviewer" } } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("full-two-svc", "head-r2") })
    .worldEvent(prodSizeOk("full-two-svc", "head-r2"), {
      bind: { $r2_rev: bindChild("reading", "reviewer") },
      expect: {
        states: { $o1: "reading", $r2_rev: "reading-reviewer" },
        trail: {
          scope: "step",
          counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 1 }],
        },
      },
    })
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2_rev" })
    .answer({ case: "$r2_rev", seat: "$rev2", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "Reopen",
          decisions: [],
          findings: [FINDING],
          recheck: "verifier-and-reviewer",
        },
      },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { readingScope: "verifier-and-reviewer" } },
        },
      },
    )
    .answer({ case: "$o1", seat: "$builder", payload: buildResult("full-two-svc", "head-r3") })
    .worldEvent(prodSizeOk("full-two-svc", "head-r3"), {
      bind: {
        $r3_ver: bindChild("reading", "verifier"),
        $r3_rev: bindChild("reading", "reviewer"),
      },
      expect: {
        states: { $o1: "reading", $r3_ver: "reading-verifier", $r3_rev: "reading-reviewer" },
        trail: {
          scope: "step",
          counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 2 }],
        },
      },
    })
    .bindSeat("$ver3", { binding: "case", role: "verifier", case: "$r3_ver" })
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3_rev" })
    .answer({ case: "$r3_ver", seat: "$ver3", payload: READY_PROOF })
    .answer({ case: "$r3_rev", seat: "$rev3", payload: READY_BREAK_FIXED })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: "full-two",
        data: {
          project: "full-two",
          title: "Full recheck on reopen",
          doneWhen: "All three readers run again on full recheck",
          subtraction: "Drop legacy codec",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .answer({ case: "$o2", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o2: "proving" } } },
    )
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$vp2", { binding: "case", role: "verifier", case: "$o2" })
    .answer(
      { case: "$o2", seat: "$vp2", payload: PROOF_ANSWER },
      { expect: { states: { $o2: "building" } } },
    )
    .answer({ case: "$o2", seat: "$b2", payload: buildResult("full-two-svc", "head-o2-r1") })
    .worldEvent(prodSizeOk("full-two-svc", "head-o2-r1"), {
      bind: {
        $o2_a1: bindChildOn("$o2", "reading", "architect"),
        $o2_v1: bindChildOn("$o2", "reading", "verifier"),
        $o2_r1: bindChildOn("$o2", "reading", "reviewer"),
      },
      expect: { states: { $o2: "reading" } },
    })
    .bindSeat("$s_o2_a1", { binding: "case", role: "architect", case: "$o2_a1" })
    .bindSeat("$s_o2_v1", { binding: "case", role: "verifier", case: "$o2_v1" })
    .bindSeat("$s_o2_r1", { binding: "case", role: "reviewer", case: "$o2_r1" })
    .answer({ case: "$o2_a1", seat: "$s_o2_a1", payload: { _tag: "Reopen", findings: [FINDING] } })
    .answer({ case: "$o2_v1", seat: "$s_o2_v1", payload: READY_PROOF })
    .answer({ case: "$o2_r1", seat: "$s_o2_r1", payload: READY_BREAK })
    .answer(
      {
        case: "$o2",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "full" },
      },
      { expect: { states: { $o2: "building" }, data: { $o2: { readingScope: "full" } } } },
    )
    .answer({ case: "$o2", seat: "$b2", payload: buildResult("full-two-svc", "head-o2-r2") })
    .worldEvent(prodSizeOk("full-two-svc", "head-o2-r2"), {
      bind: {
        $o2_a2: bindChildOn("$o2", "reading", "architect"),
        $o2_v2: bindChildOn("$o2", "reading", "verifier"),
        $o2_r2: bindChildOn("$o2", "reading", "reviewer"),
      },
      expect: {
        states: {
          $o2: "reading",
          $o2_a2: "reading-architect",
          $o2_v2: "reading-verifier",
          $o2_r2: "reading-reviewer",
        },
        trail: {
          scope: "step",
          counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 3 }],
        },
      },
    })
    .build();

  // Story 3: a decision the lead records on the parent reaches every part, including one opened
  // after it, through the part's lineage, and no part holds a copy.
  const PARENT_DECISIONS = [
    { fact: "f-000007", role: "architect", decisions: [] },
    { fact: "f-000036", role: "lead", decisions: [] },
    { fact: "f-000041", role: "lead", decisions: [SCHEMA_DECISION] },
  ];
  const AFTER_PART_TWO = [...PARENT_DECISIONS, { fact: "f-000044", role: "lead", decisions: [] }];
  const leadDecide = startDesignSplit(
    "guild/story-3-lead-decide-reaches-later-part",
    "Story 3: a lead Decide on a split parent reaches a part opened after it",
    ["story-3"],
    cfg,
    "alpha",
  )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part one schema boundary",
          doneWhen: "Part one closed",
          after: [],
        },
      },
      { bind: { $p1: bindChild("outcome") }, expect: { states: { $o1: "parts-open" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Decide", decisions: [] } },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/decisions", code: "too-short" }],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Decide", decisions: [SCHEMA_DECISION] } },
      { expect: { states: { $o1: "parts-open" }, data: { $o1: { decisions: PARENT_DECISIONS } } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part two runtime wiring",
          doneWhen: "Part two closed",
          after: [],
        },
      },
      { bind: { $p2: bindChild("outcome") }, expect: { states: { $o1: "parts-open" } } },
    )
    .bindSeat(
      "$builder_p2",
      { binding: "case", role: "builder", case: "$p2" },
      {
        expect: {
          views: {
            $builder_p2: {
              caseData: { $o1: { decisions: AFTER_PART_TWO }, $p2: { decisions: [] } },
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Decide", decisions: [WIRING_DECISION] } },
      {
        expect: {
          states: { $o1: "waiting-parts" },
          views: {
            $builder_p2: {
              caseData: {
                $o1: {
                  decisions: [
                    ...AFTER_PART_TWO,
                    { fact: "f-000052", role: "lead", decisions: [WIRING_DECISION] },
                  ],
                },
              },
            },
          },
        },
      },
    )
    .build();

  return {
    splitPartAfterOrdering,
    orderedChildInvalidAfterRecovery,
    approvedDesignSizeReopen,
    splitPartSkipsRecursiveSize,
    selectiveRecheckOnReopen,
    leadDecide,
  };
}
