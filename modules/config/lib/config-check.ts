import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  admitGuildConfig,
  getAdmittedProject,
  getAdmittedRepo,
  type AdmittedGuildConfig,
} from "./admit.ts";
import { evaluateMeasure } from "./measure.ts";
import { resolveSettings } from "./resolve.ts";
import { MeasureId, ProjectId, RepoId } from "./schema.ts";

const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;

const ConfigCheckInputSchema = Schema.Struct({
  kind: Schema.Literal("guild.config-check"),
  rawConfig: Schema.optionalKey(Schema.Unknown),
  resolveFor: Schema.optionalKey(Schema.Struct({ projectId: ProjectId, repoId: RepoId })),
  measureCheck: Schema.optionalKey(
    Schema.Struct({
      projectId: ProjectId,
      repoId: RepoId,
      measureId: MeasureId,
      rawAmount: Schema.Union([Schema.Finite, Schema.Null]),
      unit: Schema.String,
    }),
  ),
});

const ConfigCheckArgsSchema = Schema.Struct({
  stepIndex: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  input: ConfigCheckInputSchema,
  scenarioConfig: Schema.Unknown,
});

const decodeArgs = Schema.decodeUnknownResult(ConfigCheckArgsSchema);

export interface ConfigCheckProblem {
  readonly code: "INVALID_INPUT" | "UNKNOWN_TARGET";
  readonly message: string;
}

export interface ConfigCheckAnswer {
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly scenarioConfig?: AdmittedGuildConfig;
}

export function checkGuildConfig(
  args: unknown,
): Result.Result<ConfigCheckAnswer, ConfigCheckProblem> {
  const decoded = decodeArgs(args, DECODE_OPTS);
  if (Result.isFailure(decoded)) {
    return Result.fail({ code: "INVALID_INPUT", message: decoded.failure.message });
  }
  const { input, scenarioConfig } = decoded.success;
  const admitted = admitGuildConfig(
    input.rawConfig !== undefined ? input.rawConfig : scenarioConfig,
  );
  if (Result.isFailure(admitted)) {
    return Result.succeed({ extensions: { "guild.config-errors": admitted.failure } });
  }
  const config = admitted.success;
  const extensions: Record<string, unknown> = { "guild.config-errors": [] };
  if (input.resolveFor !== undefined) {
    const { projectId, repoId } = input.resolveFor;
    const project = getAdmittedProject(config, projectId);
    const repo = getAdmittedRepo(config, projectId, repoId);
    if (project === undefined || repo === undefined) {
      return unknownTarget(projectId, repoId);
    }
    extensions["guild.resolved-project"] = {
      id: project.data.id,
      area: project.data.area,
      kinds: project.data.kinds,
      protocols: project.data.protocols,
      productionReady: project.data.productionReady,
      ...(project.data.delivery === undefined ? {} : { delivery: project.data.delivery }),
      ...(project.data.cargoProofCache !== undefined
        ? { cargoProofCache: project.data.cargoProofCache }
        : {}),
    };
    extensions["guild.resolved-repo"] = {
      repoId: repo.data.id,
      ...(repo.data.idealPath !== undefined ? { idealPath: repo.data.idealPath } : {}),
      recipes: repo.data.recipes,
      ci: repo.data.ci,
      productionCheck: repo.data.productionCheck,
      measures: repo.data.measures,
      settings: resolveSettings(config, {
        areaId: project.data.area,
        projectId: project.data.id,
        repoId: repo.data.id,
      }),
    };
  }
  if (input.measureCheck !== undefined) {
    const { projectId, repoId, measureId, rawAmount, unit } = input.measureCheck;
    const repo = getAdmittedRepo(config, projectId, repoId);
    if (repo === undefined) {
      return unknownTarget(projectId, repoId);
    }
    const reading = evaluateMeasure(repo, measureId, rawAmount, unit);
    extensions["guild.measure-result"] = Result.isSuccess(reading)
      ? { ok: true, reading: reading.success }
      : { ok: false, error: reading.failure };
  }
  return Result.succeed(
    input.rawConfig === undefined ? { extensions, scenarioConfig: config } : { extensions },
  );
}

function unknownTarget(
  projectId: string,
  repoId: string,
): Result.Result<never, ConfigCheckProblem> {
  return Result.fail({
    code: "UNKNOWN_TARGET",
    message: `Unknown project/repo (${projectId}/${repoId})`,
  });
}
