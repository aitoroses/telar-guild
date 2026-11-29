import { testConfig, testConfigInput } from "../../config/index.ts";
import { storyScenario } from "./builder.ts";
import { checkGateReleaseSpec } from "./templates.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { scenarioId, storyId, type ScenarioV1 } from "./types.ts";

function unknownProtocolRefused(): ScenarioV1 {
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
        extensions: {
          "guild.config-errors": [],
          "guild.resolved-project": {
            id: baseProj.id,
            protocols: ["outcome"],
          },
        },
      },
      { id: "admit-built-in-kind", note: "built-in kinds resolve only defined protocols" },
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
      { id: "refuse-unknown-protocols", note: "unknown protocols fail admission with valid names" },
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
      {
        id: "refuse-unknown-without-outcome",
        note: "unknown protocol without outcome reports both UnknownProtocol and MissingOutcomeProtocol",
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
