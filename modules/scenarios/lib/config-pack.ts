import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { admitGuildConfig, isAdmittedGuildConfig } from "../../config/index.ts";
import { scenario } from "./builder.ts";
import { checkGateReleaseSpec } from "./templates.ts";
import { scenarioId, type ScenarioV1 } from "./types.ts";

export function configScenarioPack(rawTeamConfig: unknown): readonly ScenarioV1[] {
  const raw: unknown = isAdmittedGuildConfig(rawTeamConfig) ? rawTeamConfig.raw : rawTeamConfig;
  const spec = checkGateReleaseSpec();
  const admitted = admitGuildConfig(raw);
  const isPlainObj = Predicate.isObject(raw) && !Array.isArray(raw);

  if (Result.isFailure(admitted)) {
    const base = scenario({
      id: scenarioId("config/team-config-validation"),
      title: "Team configuration passes admitGuildConfig with zero errors",
      spec,
    });
    return [
      (isPlainObj
        ? base
            .config(raw)
            .extension(
              { kind: "guild.config-check" },
              { extensions: { "guild.config-errors": [] } },
            )
        : base.extension(
            { kind: "guild.config-check", rawConfig: raw },
            { extensions: { "guild.config-errors": [] } },
          )
      ).build(),
    ];
  }

  let builder = scenario({
    id: scenarioId("config/team-config-pack"),
    title: "Team configuration admits and resolves every configured project and repo",
    spec,
  })
    .config(admitted.success.raw)
    .extension(
      { kind: "guild.config-check" },
      { extensions: { "guild.config-errors": [] } },
      "admit raw team configuration",
    );

  for (const project of admitted.success.projects) {
    for (const repo of project.repos) {
      builder = builder.extension(
        {
          kind: "guild.config-check",
          resolveFor: { projectId: project.data.id, repoId: repo.data.id },
        },
        {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-project": {
              id: project.data.id,
              area: project.data.area,
              protocols: [...project.data.protocols],
            },
            "guild.resolved-repo": {
              repoId: repo.data.id,
              idealPath: repo.data.idealPath,
              ci: repo.data.ci,
              productionCheck: repo.data.productionCheck,
            },
          },
        },
        `resolve ${project.data.id}/${repo.data.id}`,
      );
    }
  }

  return [builder.build()];
}
