import {
  FINDING,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  bindChild,
  buildResult,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const ROUND_2 = {
  $r2_arch: bindChild("reading", "architect"),
  $r2_ver: bindChild("reading", "verifier"),
  $r2_rev: bindChild("reading", "reviewer"),
} as const;

const delta = (reader: string) => ({ reader, head: "head-2", previousHead: "head-1" });

export function buildDeltaReadingScenarios(): readonly NamedScenarioFile[] {
  const scenario = driveToReading({
    id: "guild/w68-delta-readings",
    title: "A later round's readings open with the head range since the previous round",
    stories: ["story-14", "story-17"],
    config: outcomeConfig([{ id: "alpha" }]),
    project: "alpha",
    head: "head-1",
  })
    .bindSeat("$arch1", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      { case: "$r_arch", seat: "$arch1", payload: READY_SHAPE },
      { expect: { data: { $r_arch: { reader: "architect", head: "head-1" } } } },
    )
    .answer({ case: "$r_ver", seat: "$ver1", payload: READY_PROOF })
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Reopen", findings: [FINDING] } },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { previousHead: "head-1", reopened: true } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("alpha-svc", "head-2") },
      {
        bind: ROUND_2,
        expect: {
          states: { $o1: "reading" },
          data: {
            $r2_arch: delta("architect"),
            $r2_ver: delta("verifier"),
            $r2_rev: delta("reviewer"),
          },
        },
      },
    )
    .bindSeat(
      "$rev2",
      { binding: "case", role: "reviewer", case: "$r2_rev" },
      {
        expect: {
          views: {
            $rev2: {
              visibleCases: ["$r2_rev", "$o1"],
              hiddenCases: ["$proof", "$r2_arch", "$r2_ver", "$r_arch", "$r_ver", "$r_rev"],
            },
          },
        },
      },
    )
    .build();
  return [{ fileName: "79-w68-delta-readings.scenario.json", scenario }];
}
