import path from "node:path";
import { admitGuildConfigFile } from "../../config/index.ts";
import { storyScenario } from "./builder.ts";
import { driveOutcome } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { scenarioId, storyId } from "./types.ts";

export const PILOT_CONFIG_PATH: string = path.resolve(
  import.meta.dirname,
  "../../../pilot/telar.config.json",
);

export function buildPilotScenarios(): readonly NamedScenarioFile[] {
  const pilot = storyScenario({
    id: scenarioId("guild/pilot-outcome-light-root-to-seen-by-check"),
    title: "Pilot: an outcome-light root case on telar runs from ordered to closed, seen by check",
    stories: [storyId("story-12"), storyId("story-18"), storyId("story-21")],
    origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
  })
    .world({ clockStart: "2026-11-29T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome-light",
        scope: "telar",
        data: {
          project: "telar",
          title: "Core tests use MemoryTrailStore, and the TestStore helper is gone",
          doneWhen: "No TestStore in telar-core, just check green, test count unchanged",
          subtraction: "Delete TestStore from the telar-core test helpers",
        },
      },
      { states: { $o1: "ordered" } },
    )
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: "telar" })
    .bindSeat("$builder", { binding: "scope", role: "builder", scope: "telar" });

  return [
    {
      fileName: "90-pilot-outcome-light-root.scenario.json",
      scenario: driveOutcome(pilot, {
        case: "$o1",
        lead: "$lead",
        builder: "$builder",
        prefix: "o1",
        project: "telar",
        repo: "telar",
        head: "pilot-head-1",
        from: "shaped",
        afterMerge: "seen-checking",
        to: "closed",
      }).build(),
    },
  ];
}
