import * as Result from "effect/Result";
import { admitGuildConfig } from "./admit.ts";
import {
  accountId,
  areaId,
  kindId,
  projectId,
  providerId,
  repoId,
  secretRef,
  type AdmittedGuildConfig,
  type GuildConfigInput,
} from "./schema.ts";

export function testConfigInput(overrides?: Partial<GuildConfigInput>): GuildConfigInput {
  return {
    format: "telar-guild.config/1",
    defaults: {
      maxReopenRounds: 2,
      maxOpenProposals: 5,
      maxExchangesPerConversation: 50,
      allowNoRegressionOverride: false,
      requireDesignReview: true,
      spendCapUsd: 100,
    },
    seating: {
      "chief-of-staff": { provider: providerId("provider-a"), model: "model-v1", effort: "medium" },
      lead: { provider: providerId("provider-a"), model: "model-v1", effort: "high" },
      builder: {
        provider: providerId("provider-a"),
        model: "model-v1",
        effort: "medium",
        fallback: { provider: providerId("provider-b"), model: "model-v2", effort: "low" },
      },
    },
    accounts: [
      {
        id: accountId("account-primary"),
        provider: providerId("provider-a"),
        secretRef: secretRef("env:PROVIDER_A_KEY"),
        cap: 0.9,
        allowedAreas: [areaId("core"), areaId("platform")],
      },
      {
        id: accountId("account-backup"),
        provider: providerId("provider-b"),
        secretRef: secretRef("env:PROVIDER_B_KEY"),
        cap: 0.5,
      },
    ],
    areas: [
      { id: areaId("core"), folder: "areas/core" },
      { id: areaId("platform"), folder: "areas/platform", overrides: { maxReopenRounds: 3 } },
    ],
    projects: [
      {
        id: projectId("demo-app"),
        area: areaId("core"),
        kinds: [kindId("service")],
        repos: [
          {
            id: repoId("api-service"),
            remote: "git@example.invalid:team/api-service.git",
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
            remote: "git@example.invalid:team/shared-lib.git",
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
