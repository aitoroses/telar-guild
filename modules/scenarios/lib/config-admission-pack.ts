import type { TelarScenarioV1 } from "telar/scenario";
import { testConfig, testConfigInput } from "../../config/index.ts";
import { checkGateReleaseSpec } from "./check-gate-spec.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

function unknownProtocolRefused(): TelarScenarioV1 {
  const base = testConfigInput();
  const baseProj = base.projects[0];
  if (baseProj === undefined) {
    throw new Error("testConfigInput missing base project");
  }
  const spec = checkGateReleaseSpec();
  return storyScenario({
    id: scenarioId("config/unknown-protocol-refused"),
    title: "Story 49: admission refuses unknown project protocols with UnknownProtocol",
    stories: [storyId("story-49")],
    origin: { kind: "plugin-config", config: testConfig(), spec },
  })
    .extension(
      {
        kind: "guild.config-check",
        resolveFor: { projectId: baseProj.id, repoId: baseProj.repos[0].id },
      },
      {
        id: "admit-built-in-kind",
        note: "built-in kinds resolve only defined protocols",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-project": {
              id: baseProj.id,
              protocols: ["outcome"],
            },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          projects: [{ ...baseProj, protocols: ["outcome", "health", "release"] }],
        },
      },
      {
        id: "refuse-unknown-protocols",
        note: "unknown protocols fail admission with valid names",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                path: ["projects", 0, "protocols", 1],
                code: "UnknownProtocol",
                fix: { $contains: "outcome" },
              },
              {
                stage: "semantic",
                path: ["projects", 0, "protocols", 2],
                code: "UnknownProtocol",
                fix: { $contains: "outcome" },
              },
            ],
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          projects: [{ ...baseProj, protocols: ["health"] }],
        },
      },
      {
        id: "refuse-unknown-without-outcome",
        note: "unknown protocol without outcome reports both UnknownProtocol and MissingOutcomeProtocol",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                path: ["projects", 0, "protocols", 0],
                code: "UnknownProtocol",
                fix: { $contains: "outcome" },
              },
              {
                stage: "semantic",
                path: ["projects", 0, "protocols"],
                code: "MissingOutcomeProtocol",
              },
            ],
          },
        },
      },
    )
    .build();
}

export function buildConfigAdmissionScenarios(): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "07-unknown-protocol-refused.scenario.json",
      scenario: unknownProtocolRefused(),
    },
  ];
}
