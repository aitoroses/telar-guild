import {
  FINDING,
  REOPEN_BREAK,
  buildResult,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a rebound builder seat continues its predecessor's branch": an outcome
// reaches Built with a pull request head and is reopened back to building, then its builder seat
// closes and a new builder seat binds to the outcome. The closed predecessor stays on the trail
// with its case binding (the fact the runner reads to pick the new seat's base branch), the new
// seat owes the build result, and its Built names the new head. The git half (the new seat's
// worktree starts from the predecessor's pushed branch) is proved by the runner's real-git tests.

const REPO = "alpha-svc";
const cfg = outcomeConfig([{ id: "alpha" }]);

export function buildOutcomeReseatProofScenarios(): readonly NamedScenarioFile[] {
  const scenario = driveToReading({
    id: "guild/story-47-reseat-builder-mid-build-with-open-pr",
    title:
      "Story 47: a builder seat replaced mid-build with an open pull request leaves its successor owing the result, which names the new head",
    stories: ["story-47", "story-12"],
    config: cfg,
    project: "alpha",
    head: "head-a",
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_rev", seat: "$rev_r", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      {
        expect: {
          states: { $o1: "building" },
          seatDebts: { $builder: [{ case: "$o1", shape: "outcome-build-result" }] },
        },
      },
    )
    .closeSeat("$builder", {
      expect: {
        states: { $o1: "building" },
        trail: { scope: "step", contains: [{ kind: "seat-closed", seat_id: "$builder" }] },
      },
    })
    .bindSeat(
      "$builder2",
      { binding: "case", role: "builder", case: "$o1" },
      {
        expect: {
          states: { $o1: "building" },
          seatDebts: { $builder2: [{ case: "$o1", shape: "outcome-build-result" }] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder2", payload: buildResult(REPO, "head-b") },
      {
        expect: {
          states: { $o1: "result-sizing" },
          seatDebts: { $builder2: [] },
          world: {
            awaitedChecks: [
              {
                check: "result.prod-size",
                args: { repo: REPO, head: "head-b", maxLines: 1000, attempt: "" },
              },
            ],
          },
        },
      },
    )
    .build();
  return [{ fileName: "708-story-47-reseat-builder-mid-build.scenario.json", scenario }];
}
