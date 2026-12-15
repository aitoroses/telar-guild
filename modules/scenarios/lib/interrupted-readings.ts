import {
  FINDING,
  READY_BREAK_FIXED,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  bindChild,
  buildResult,
  driveToFullReading,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const interrupt = {
  _tag: "RecordInterruption",
  head: "head-a",
  reader: "architect",
  reason: "The reader stopped without submitting a verdict",
} as const;
const reopen = { _tag: "Reopen", findings: [FINDING], decisions: [], recheck: "reviewer" } as const;
const refused = {
  expect: { result: { ok: false }, trail: { scope: "step", absent: [{}] } },
} as const;
const allReaders = {
  $a2: bindChild("reading", "architect"),
  $v2: bindChild("reading", "verifier"),
  $r2: bindChild("reading", "reviewer"),
} as const;

export function interruptedReadings(): readonly NamedScenarioFile[] {
  const rejected = (name: string) =>
    driveToFullReading({
      id: `guild/story-21-interruption-${name}`,
      title: `Story 21: an interrupted reading on a rejected round requires full review after ${name}`,
      stories: ["story-21", "story-15"],
      config: outcomeConfig([{ id: "full", overrides: { readers: "full", maxReopenRounds: 1 } }]),
      project: "full",
    })
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
      .bindSeat("$ver", { binding: "case", role: "verifier", case: "$r_ver" })
      .answer({ case: "$r_ver", seat: "$ver", payload: READY_PROOF })
      .answer({ case: "$o1", seat: "$cos", payload: interrupt }, refused)
      .answer({ case: "$r_rev", seat: "$rev", payload: REOPEN_BREAK })
      .answer(
        { case: "$o1", seat: "$cos", payload: { ...interrupt, head: "other-head" } },
        { expect: { states: { $r_arch: "reading-architect" } } },
      )
      .answer({ case: "$o1", seat: "$lead", payload: interrupt }, refused)
      .answer(
        { case: "$o1", seat: "$cos", payload: interrupt },
        {
          expect: {
            states: { $r_arch: "interrupted", $r_rev: "reopen", $r_ver: "ready", $o1: "reading" },
          },
        },
      )
      .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } }, refused)
      .answer(
        { case: "$o1", seat: "$lead", payload: reopen },
        {
          expect: {
            states: { $o1: "building" },
            data: { $o1: { readingScope: "full", priorFindings: [FINDING] } },
          },
        },
      )
      .answer(
        { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-b") },
        {
          bind: allReaders,
          expect: {
            states: { $a2: "reading-architect", $v2: "reading-verifier", $r2: "reading-reviewer" },
          },
        },
      )
      .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
      .bindSeat("$ver2", { binding: "case", role: "verifier", case: "$v2" })
      .bindSeat("$arch2", { binding: "case", role: "architect", case: "$a2" })
      .answer({ case: "$o1", seat: "$cos", payload: interrupt }, refused)
      .answer({ case: "$v2", seat: "$ver2", payload: READY_PROOF });
  const recover = rejected("correction")
    .answer({ case: "$r2", seat: "$rev2", payload: READY_BREAK_FIXED })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } }, refused)
    .answer({ case: "$a2", seat: "$arch2", payload: READY_SHAPE })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();
  const escalate = rejected("escalation")
    .answer({ case: "$r2", seat: "$rev2", payload: REOPEN_BREAK_STILL_OPEN })
    .answer(
      { case: "$o1", seat: "$cos", payload: { ...interrupt, head: "head-b" } },
      { expect: { states: { $a2: "interrupted" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: reopen },
      { expect: { result: { ok: false, code: "BOUND_REACHED" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "How should the unresolved finding be addressed?",
        },
      },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer({
      case: "$esc",
      seat: "$cos",
      payload: { _tag: "CloseRequest", reason: "Grant a final correction" },
    })
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "AcceptWithWaiver",
          waivedFindings: [FINDING],
          followUp: "Revisit later",
          reason: "Attempted waiver",
        },
      },
      refused,
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" }, data: { $o1: { readingScope: "full" } } } },
    )
    .build();
  return [
    { fileName: "story-21-interruption-correction.scenario.json", scenario: recover },
    { fileName: "story-21-interruption-escalation.scenario.json", scenario: escalate },
  ];
}
