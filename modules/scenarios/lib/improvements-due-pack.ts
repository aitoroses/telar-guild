import { improvementsDue } from "../../queries/index.ts";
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
      retro: { everyOutcomes: 1, cadence: "daily" },
      garden: { rotation: { every: "monthly", modes: ["verify", "shape"] } },
    },
  );
  const opened = storyScenario({
    id: scenarioId("guild/story-37-active-improvement-windows"),
    title: "The chief sees one answer per active project or repository after the UTC boundary",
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
  const common = { case: "c-000001", project, activity: 1 };
  return {
    fileName: "active-improvement-windows.scenario.json",
    scenario,
    queryProofs: [
      {
        view: improvementsDue,
        rows: [
          { ...common, repo: "", mode: "retro", answer: { _tag: "OpenRetro", project } },
          {
            ...common,
            repo,
            mode: "verify",
            answer: { _tag: "OpenGarden", project, repo, mode: "verify" },
          },
        ],
      },
    ],
  };
}
