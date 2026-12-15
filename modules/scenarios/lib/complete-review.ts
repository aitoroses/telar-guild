import {
  FINDING,
  READY_BREAK,
  READY_PROOF,
  READY_SHAPE,
  SMALL_DESIGN,
  bindChild,
  buildResult,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const extend = {
  case: "$o1",
  seat: "$cos",
  payload: {
    _tag: "CompleteReview",
    reason: "The result includes a boundary change from an unmerged predecessor.",
  },
} as const;
const accept = { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } } as const;
const refused = {
  expect: { result: { ok: false }, trail: { scope: "step", absent: [{}] } },
} as const;

export function completeReview(): readonly NamedScenarioFile[] {
  const submitted = (readers: "full" | "reviewer", name: string = readers) =>
    driveToReading({
      id: `guild/story-21-complete-review-${name}`,
      title: `Story 21: complete a review of the submitted head (${name})`,
      stories: ["story-21", "story-15"],
      config: outcomeConfig([{ id: "app", overrides: { readers } }]),
      project: "app",
      design: { ...SMALL_DESIGN, changeKind: "same-shape" },
    })
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
      .answer(extend, refused)
      .answer({ case: "$r_rev", seat: "$rev", payload: READY_BREAK });
  const extended = (name: string) =>
    submitted("full", name)
      .answer({ ...extend, seat: "$lead" }, refused)
      .answer(extend, {
        bind: { $a: bindChild("reading", "architect"), $v: bindChild("reading", "verifier") },
        expect: {
          states: {
            $r_rev: "ready",
            $o1: "reading",
            $a: "reading-architect",
            $v: "reading-verifier",
          },
          data: { $a: { head: "head-a" }, $v: { head: "head-a" } },
        },
      })
      .bindSeat("$arch", { binding: "case", role: "architect", case: "$a" })
      .bindSeat("$ver", { binding: "case", role: "verifier", case: "$v" })
      .answer({ case: "$v", seat: "$ver", payload: READY_PROOF })
      .answer(accept, refused);
  const full = extended("full")
    .answer({ case: "$a", seat: "$arch", payload: READY_SHAPE })
    .answer(extend, refused)
    .answer(accept, { expect: { states: { $o1: "merging" } } })
    .build();
  const correction = extended("correction")
    .answer({ case: "$a", seat: "$arch", payload: { _tag: "Reopen", findings: [FINDING] } })
    .answer(accept, refused)
    .answer({
      case: "$o1",
      seat: "$lead",
      payload: {
        _tag: "Reopen",
        findings: [FINDING],
        decisions: [],
        recheck: "full",
      },
    })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("app-svc", "head-b") },
      {
        bind: {
          $a2: bindChild("reading", "architect"),
          $v2: bindChild("reading", "verifier"),
          $r2: bindChild("reading", "reviewer"),
        },
        expect: {
          states: { $a2: "reading-architect", $v2: "reading-verifier", $r2: "reading-reviewer" },
          data: { $a2: { head: "head-b" }, $v2: { head: "head-b" }, $r2: { head: "head-b" } },
        },
      },
    )
    .build();
  const ordinary = submitted("reviewer")
    .answer(extend, refused)
    .answer(accept, { expect: { states: { $o1: "merging" } } })
    .build();
  return [
    { fileName: "story-21-complete-review-full.scenario.json", scenario: full },
    { fileName: "story-21-complete-review-correction.scenario.json", scenario: correction },
    { fileName: "story-21-complete-review-reviewer.scenario.json", scenario: ordinary },
  ];
}
