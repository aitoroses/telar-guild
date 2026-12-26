import { improvementsDue, investigationProgress } from "../../queries/index.ts";
import { driveOutcome, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

export function improvementsDueProof(): NamedScenarioFile {
  const project = "alpha";
  const repo = "alpha-svc";
  const config = outcomeConfig(
    [
      {
        id: project,
        productionCheck: {
          _tag: "Endpoint",
          url: "https://alpha.example.invalid/health",
          expectStatus: 200,
        },
      },
    ],
    {
      retro: { everyOutcomes: 1 },
      garden: { everyOutcomes: 1 },
    },
  );
  const opened = storyScenario({
    id: scenarioId("guild/story-37-active-improvement-windows"),
    title: "One completed delivery can make both independent investigations due",
    stories: [storyId("story-37")],
    origin: { kind: "compiled-from-config", config },
  })
    .world({ clockStart: "2026-01-31T23:59:59Z" })
    .open("$area", { protocol: "area", data: { area: project } })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: project })
    .clock({ advanceMs: 1000 })
    .open("$o", {
      protocol: "outcome",
      scope: project,
      data: {
        project,
        title: "Remove duplicate checks",
        doneWhen: "Only one check runs",
        subtraction: "Remove obsolete check",
      },
    });
  const scenario = driveOutcome(opened, {
    case: "$o",
    lead: "$lead",
    prefix: "alpha",
    project,
    head: "head-one",
    from: "designing",
    to: "closed",
  }).build();
  const common = { case: "c-000001", project, activity: 1, notified: 0 };
  const progress = {
    case: "c-000001",
    project,
    activity: 1,
    threshold: 1,
    remaining: 0,
    cadence: "none",
  };
  return {
    fileName: "active-improvement-windows.scenario.json",
    scenario,
    queryProofs: [
      {
        view: investigationProgress,
        rows: [
          { ...progress, repo: "", mode: "retro" },
          { ...progress, repo, mode: "garden" },
        ],
      },
      {
        view: improvementsDue,
        rows: [
          { ...common, repo: "", mode: "retro", answer: { _tag: "OpenRetro", project } },
          {
            ...common,
            repo,
            mode: "garden",
            answer: { _tag: "OpenGarden", project, repo, mode: "garden" },
          },
        ],
      },
    ],
  };
}
