import * as Result from "effect/Result";
import { admitGuildConfig, type AdmittedGuildConfig } from "./admit.ts";
import { areaId, kindId, projectId, providerId, repoId, type GuildConfigInput } from "./schema.ts";

export function testConfigInput(overrides?: Partial<GuildConfigInput>): GuildConfigInput {
  const areas = overrides?.areas ?? [
    { id: areaId("core") },
    { id: areaId("platform"), overrides: { maxReopenRounds: 1 } },
  ];
  return {
    format: "telar-guild.config/1",
    defaults: {
      maxReopenRounds: 1,
      maxExchangesPerConversation: 50,
      allowNoRegressionOverride: false,
      spendCapUsd: 100,
    },
    providerPool: {
      default: [
        {
          provider: providerId("provider-a"),
          model: "model-v1",
          effort: "medium",
          cap: 0.9,
          allowedAreas: areas.map((a) => a.id),
        },
        {
          provider: providerId("provider-b"),
          model: "model-v2",
          effort: "low",
          cap: 0.5,
        },
      ],
      roles: {
        lead: [
          {
            provider: providerId("provider-a"),
            model: "model-v1",
            effort: "high",
          },
        ],
      },
      cooldownSeconds: 300,
    },
    areas,
    projects: [
      {
        id: projectId("demo-app"),
        area: areaId("core"),
        kinds: [kindId("service")],
        repos: [
          {
            id: repoId("api-service"),
            remote: "git@github.com:team/api-service.git",
            defaultBranch: "main",
            idealPath: "docs/api-ideal.md",
            ci: { _tag: "Checks", requiredChecks: ["deploy-smoke"] },
            productionCheck: {
              _tag: "Endpoint",
              url: "https://api.example.invalid/health",
              expectStatus: 200,
              versionField: "sha",
            },
          },
          {
            id: repoId("shared-lib"),
            remote: "git@github.com:team/shared-lib.git",
            defaultBranch: "main",
            idealPath: "docs/lib-ideal.md",
            ci: { _tag: "Checks", requiredChecks: ["library-tests"] },
            productionCheck: {
              _tag: "NotProductionReady",
              reason: "shared library has no production endpoint",
            },
          },
        ],
        doneWhen: "Both api-service and shared-lib pass checks and api-service is observed live",
        productionReady: true,
      },
    ],
    ...overrides,
  };
}

export function testConfig(overrides?: Partial<GuildConfigInput>): AdmittedGuildConfig {
  const result = admitGuildConfig(testConfigInput(overrides));
  if (Result.isFailure(result)) {
    throw new Error(`testConfig failed admission: ${JSON.stringify(result.failure)}`);
  }
  return result.success;
}
