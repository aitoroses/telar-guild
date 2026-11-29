import path from "node:path";
import { admitGuildConfigFile } from "../../config/index.ts";
import { storyScenario } from "./builder.ts";
import { READY_SHAPE, bindChild, driveOutcome } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { scenarioId, storyId } from "./types.ts";

export const PILOT_CONFIG_PATH: string = path.resolve(
  import.meta.dirname,
  "../../../pilot/telar.config.json",
);

export function buildPilotScenarios(): readonly NamedScenarioFile[] {
  const design = {
    summary:
      "Load the installation that `telar.config.ts` imports and `telar.lock` pins and run its plugin in QuickJS",
    removes: "Remove installation loading from guild",
    plan: [{ title: "Introduce the transport boundary and wire QuickJS", estLines: 240 }],
    estimatedLines: 240,
    changesShape: true,
  };
  const pilot = storyScenario({
    id: scenarioId("guild/pilot-outcome-root-to-seen-by-check"),
    title: "Pilot: an outcome root case on telar runs from ordered to closed, seen by check",
    stories: [storyId("story-12"), storyId("story-18"), storyId("story-21")],
    origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
  })
    .world({ clockStart: "2026-11-29T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "telar",
        data: {
          project: "telar",
          title:
            "Load the installation that `telar.config.ts` imports and `telar.lock` pins in telar-js and QuickJS",
          doneWhen: "The score example runs without flags",
          subtraction: "Remove installation loading from guild",
        },
      },
      {
        states: { $o1: "designing" },
        trail: {
          scope: "step",
          contains: [{ kind: "step-taken", step: "start", from: "ordered", to: "designing" }],
        },
      },
    )
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: "telar" })
    .bindSeat("$builder", { binding: "scope", role: "builder", scope: "telar" })
    .answer(
      { case: "$o1", seat: "$builder", payload: design },
      {
        bind: { $design: bindChild("reading", "architect") },
        expect: { states: { $o1: "design-review" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $o1: "design-review" },
        },
      },
    )
    .bindSeat(
      "$architect",
      { binding: "case", role: "architect", case: "$design" },
      {
        views: {
          $architect: {
            visibleCases: ["$design", "$o1"],
            caseData: { $o1: design },
          },
        },
      },
    )
    .answer(
      { case: "$design", seat: "$architect", payload: READY_SHAPE },
      { expect: { states: { $design: "ready", $o1: "shaped" } } },
    );

  return [
    {
      fileName: "90-pilot-outcome-root.scenario.json",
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
