import { testConfig, testConfigInput } from "../../config/index.ts";
import { SMALL_DESIGN } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "guild on the ideal experience, part 1", written from its doneWhen,
// invariants and outOfScope alone. A configuration that sets slots.build to 2 is admitted. Of
// three outcomes the lead sends to build, two build and the third waits in going with its Go
// recorded and no stuck seat, and it builds once a running outcome leaves building.

const input = testConfigInput();
const cfg = testConfig({ ...input, slots: { build: 2 } } as Partial<typeof input>);
const PROJECT = input.projects[0]?.id ?? "alpha";
const design = { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" } as const;
const go = { _tag: "Go", decisions: [] } as const;

export function buildOutcomeBuildSlotProofScenarios(): readonly NamedScenarioFile[] {
  const open = (n: 1 | 2 | 3) => ({
    protocol: "outcome",
    scope: PROJECT,
    data: {
      project: PROJECT,
      title: `Outcome ${n}`,
      doneWhen: "Checks green and observed",
      subtraction: "Remove superseded code path",
    },
  });
  const scenario = storyScenario({
    id: scenarioId("guild/story-12-build-slot-two-builds-and-the-third-waits-in-going"),
    title:
      "Story 12: with slots.build at 2 two outcomes build and the third waits in going, owing nothing stuck",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", open(1), { expect: { states: { $o1: "designing" } } })
    .open("$o2", open(2), { expect: { states: { $o2: "designing" } } })
    .open("$o3", open(3), { expect: { states: { $o3: "designing" } } })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .answer(
      { case: "$o1", seat: "$architect", payload: design },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o2", seat: "$architect", payload: design },
      { expect: { states: { $o2: "shaped" } } },
    )
    .answer(
      { case: "$o3", seat: "$architect", payload: design },
      { expect: { states: { $o3: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: go },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: go },
      { expect: { states: { $o2: "building" } } },
    )
    .answer({ case: "$o3", seat: "$lead", payload: go }, { expect: { states: { $o3: "going" } } })
    .build();
  return [{ fileName: "701-story-12-build-slot-two-builds-third-waits.scenario.json", scenario }];
}
