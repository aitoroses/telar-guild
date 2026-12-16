import { GO, REDESIGN_REASON } from "./delivery-decisions.ts";
import type { TelarScenarioV1 } from "telar/scenario";
import {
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
  driveOutcome,
  driveToBuilding,
  driveToShaped,
  outcomeConfig,
  driveToFullReading,
} from "./outcome-template.ts";

import { SCHEMA_DECISION, WIRING_DECISION, startDesignSplit } from "./outcome-split-helpers.ts";

export function buildOutcomeSplitRecheckScenarios(
  cfg: Parameters<typeof driveToBuilding>[0]["config"],
): Readonly<
  Record<
    | "splitPartAfterOrdering"
    | "orderedChildInvalidAfterRecovery"
    | "redesignFromReading"
    | "largeDesignReopen"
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

  const redesign = {
    _tag: "ReopenDesign",
    findings: [FINDING],
    decisions: REDESIGN_REASON,
  } as const;
  const redesignFromReading = driveToFullReading({
    id: "guild/story-21-redesign-from-reading",
    title:
      "Story 21: a rejected result returns to design in the same outcome and spends the reading reopen",
    stories: ["story-21"],
    config: outcomeConfig([
      {
        id: "full",
        overrides: { readers: "full" },
        delivery: {
          mode: "enforce",
          base: { maxElapsedMinutes: 30, maxCostUsd: 5, maxReopenRounds: 1 },
        },
      },
    ]),
    project: "full",
  })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "ExtendDelivery",
          extension: { minutes: 30, usd: 0, rounds: 0, reason: "One more proof" },
        },
      },
      { expect: { result: { ok: false, code: "WRONG_ROLE" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$user",
        payload: {
          _tag: "ExtendDelivery",
          extension: { minutes: 30, usd: 0, rounds: 0, reason: "One more proof" },
        },
      },
      {
        expect: {
          states: { $o1: "reading" },
          data: {
            $o1: {
              deliveryExtensions: [{ minutes: 30, usd: 0, rounds: 0, reason: "One more proof" }],
            },
          },
        },
      },
    )
    .bindSeat("$arch1", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      {
        case: "$r_rev",
        seat: "$rev1",
        payload: { ...REOPEN_BREAK, findings: [{ ...FINDING, kind: "improvement" }] },
      },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $r_rev: "reading-reviewer" },
        },
      },
    )
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer({ case: "$r_arch", seat: "$arch1", payload: READY_SHAPE })
    .answer({ case: "$r_ver", seat: "$ver1", payload: READY_PROOF })
    .answer(
      { case: "$o1", seat: "$lead", payload: redesign },
      {
        expect: {
          states: { $o1: "designing" },
          data: { $o1: { priorFindings: [FINDING], readingScope: "full" } },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
      },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      {
        expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" }, states: { $o1: "shaped" } },
      },
    )
    .answer({ case: "$o1", seat: "$lead", payload: GO }, { expect: { states: { $o1: "proving" } } })
    .answer(
      { case: "$o1", seat: "$ver_proof", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-redesigned") },
      {
        bind: {
          $a2: bindChild("reading", "architect"),
          $v2: bindChild("reading", "verifier"),
          $r2: bindChild("reading", "reviewer"),
        },
        expect: {
          states: {
            $o1: "reading",
            $a2: "reading-architect",
            $v2: "reading-verifier",
            $r2: "reading-reviewer",
          },
          data: {
            $r2: {
              priorFindings: [FINDING],
              head: "head-redesigned",
              doneWhen: "Checks green and observed",
              subtraction: "Remove superseded code path",
            },
          },
        },
      },
    )
    .bindSeat("$arch2", { binding: "case", role: "architect", case: "$a2" })
    .bindSeat("$ver2", { binding: "case", role: "verifier", case: "$v2" })
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer({ case: "$a2", seat: "$arch2", payload: READY_SHAPE })
    .answer({ case: "$v2", seat: "$ver2", payload: READY_PROOF })
    .answer({ case: "$r2", seat: "$rev2", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", findings: [FINDING], decisions: [], recheck: "full" },
      },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "reading" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Which design assumption still fails?" },
      },
      { expect: { states: { $o1: "escalated" } } },
    )
    .build();

  const largeDesignReopen = driveToShaped({
    id: "guild/story-16-large-design-reopen",
    title: "Story 16: a revised large plan returns to the lead without a size judgment",
    stories: ["story-16"],
    config: cfg,
    project: "beta",
    design: LARGE_DESIGN,
  })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "ReopenDesign", findings: [FINDING], decisions: REDESIGN_REASON },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: { _tag: "Design", ...LARGE_DESIGN, estimatedLines: 4620 },
      },
      { expect: { states: { $o1: "shaped" }, data: { $o1: { estimatedLines: 4620 } } } },
    )
    .build();

  const splitPartSkipsRecursiveSize = startDesignSplit(
    "guild/story-23-split-part-skips-recursive-size-judgments",
    "Story 23: split child outcome (outcomeTier part) goes directly to review even above the original estimate",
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
            counts: [{ match: { kind: "case-opened", protocol: "design-size" }, equals: 0 }],
          },
        },
      },
    )
    .answer(
      { case: "$p1", seat: "$lead", payload: GO },
      { expect: { states: { $p1: "building" } } },
    )
    .bindSeat("$p1_builder", { binding: "case", role: "builder", case: "$p1" })
    .answer(
      { case: "$p1", seat: "$p1_builder", payload: buildResult("beta-svc", "head-p1-1200", 1200) },
      {
        expect: {
          states: { $p1: "reading" },
          trail: {
            scope: "all",
            counts: [
              { match: { kind: "case-opened", protocol: "design-size" }, equals: 0 },
              { match: { kind: "case-opened", protocol: "reading" }, equals: 1 },
            ],
          },
        },
      },
    )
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
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-two-svc", "head-r2") },
      {
        bind: { $r2_rev: bindChild("reading", "reviewer") },
        expect: {
          states: { $o1: "reading", $r2_rev: "reading-reviewer" },
          trail: {
            scope: "step",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 1 }],
          },
        },
      },
    )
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
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-two-svc", "head-r3") },
      {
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
      },
    )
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
    .answer({ case: "$o2", seat: "$lead", payload: GO }, { expect: { states: { $o2: "proving" } } })
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$vp2", { binding: "case", role: "verifier", case: "$o2" })
    .answer(
      { case: "$o2", seat: "$vp2", payload: PROOF_ANSWER },
      { expect: { states: { $o2: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$b2", payload: buildResult("full-two-svc", "head-o2-r1") },
      {
        bind: {
          $o2_a1: bindChildOn("$o2", "reading", "architect"),
          $o2_v1: bindChildOn("$o2", "reading", "verifier"),
          $o2_r1: bindChildOn("$o2", "reading", "reviewer"),
        },
        expect: { states: { $o2: "reading" } },
      },
    )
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
    .answer(
      { case: "$o2", seat: "$b2", payload: buildResult("full-two-svc", "head-o2-r2") },
      {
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
      },
    )
    .build();

  // Story 3: a decision the lead records on the parent reaches every part, including one opened
  // after it, through the part's lineage, and no part holds a copy.
  const PARENT_DECISIONS = [
    { fact: "f-000007", role: "architect", decisions: [] },
    { fact: "f-000020", role: "lead", decisions: [] },
    { fact: "f-000025", role: "lead", decisions: [SCHEMA_DECISION] },
  ];
  const AFTER_PART_TWO = [...PARENT_DECISIONS, { fact: "f-000029", role: "lead", decisions: [] }];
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
                    { fact: "f-000037", role: "lead", decisions: [WIRING_DECISION] },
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
    redesignFromReading,
    largeDesignReopen,
    splitPartSkipsRecursiveSize,
    selectiveRecheckOnReopen,
    leadDecide,
  };
}
