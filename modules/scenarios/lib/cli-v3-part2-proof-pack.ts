import { testConfig, testConfigInput } from "../../config/index.ts";
import { SMALL_DESIGN } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "Guild on CLI v3, part 2: protocol display, role briefs, guides and docs",
// written from its doneWhen, invariants and outOfScope alone. A federated installation, whose
// compiled spec carries every protocol display and the delegation brief on user and chief of staff,
// is admitted by the pinned telar, and an outcome still moves from designing to building on it.

const input = testConfigInput();
const cfg = testConfig({ federation: true });
const PROJECT = input.projects[0]?.id ?? "alpha";
const design = { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" } as const;
const go = { _tag: "Go", decisions: [] } as const;

export function buildCliV3Part2ProofScenarios(): readonly NamedScenarioFile[] {
  const scenario = storyScenario({
    id: scenarioId(
      "guild/story-12-federated-installation-with-displays-and-briefs-builds-an-outcome",
    ),
    title:
      "Story 12: a federated installation with every display and role brief admits an outcome from designing to building",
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
          title: "Outcome",
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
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
      { case: "$o1", seat: "$lead", payload: go },
      { expect: { states: { $o1: "building" } } },
    )
    .build();
  return [
    {
      fileName: "702-story-12-federated-displays-and-briefs-build-an-outcome.scenario.json",
      scenario,
    },
  ];
}
