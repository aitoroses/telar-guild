import type { CheckObserveDecl } from "telar/spec";
import {
  isAdmittedGuildConfig,
  repoOwnerAndName,
  type AdmittedGuildConfig,
} from "../config/index.ts";

export interface GuildObservers {
  readonly ciObserve?: CheckObserveDecl;
  readonly productionObserve?: CheckObserveDecl;
  readonly healthObserve?: CheckObserveDecl;
}

/** Derives check observer declarations (`ci.green`, `production.seen`, `health.no-regression`) from team config. */
export function guildObservers(config: AdmittedGuildConfig): GuildObservers {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("guildObservers requires an AdmittedGuildConfig from admitGuildConfig");
  }
  const ciByRepo: Record<
    string,
    {
      readonly owner: string;
      readonly name: string;
      readonly required: readonly string[];
      readonly secretRef?: string;
    }
  > = {};
  const endpointByProject: Record<
    string,
    { readonly url: string; readonly expectStatus: number; readonly versionField?: string }
  > = {};
  const logQueryByProject: Record<
    string,
    { readonly executable: string; readonly args: readonly string[] }
  > = {};
  const healthByRepo: Record<
    string,
    { readonly executable: string; readonly args: readonly string[] }
  > = {};

  for (const project of config.projects) {
    if (project.data.productionReady) {
      for (const repo of project.repos) {
        const pc = repo.data.productionCheck;
        if (pc["_tag"] === "Endpoint") {
          endpointByProject[project.data.id] = Object.freeze({
            url: pc.url,
            expectStatus: pc.expectStatus,
            ...(pc.versionField !== undefined ? { versionField: pc.versionField } : {}),
          });
          break;
        }
        if (pc["_tag"] === "LogQuery") {
          const [executable, ...args] = pc.command;
          logQueryByProject[project.data.id] = Object.freeze({
            executable,
            args: Object.freeze(args),
          });
          break;
        }
      }
    }
    for (const repo of project.repos) {
      if (repo.data.ci["_tag"] === "Checks") {
        const parsed = repoOwnerAndName(repo.data.remote);
        if (parsed !== undefined) {
          ciByRepo[repo.data.id] = Object.freeze({
            owner: parsed.owner,
            name: parsed.name,
            required: Object.freeze([...repo.data.ci.requiredChecks]),
            ...(repo.data.ci.access["_tag"] === "Token"
              ? { secretRef: repo.data.ci.access.secretRef }
              : {}),
          });
        }
      }
      if (repo.data.measureCommand !== undefined) {
        const [executable, ...args] = repo.data.measureCommand;
        healthByRepo[repo.data.id] = Object.freeze({
          executable,
          args: Object.freeze(args),
        });
      }
    }
  }

  const ciObserve: CheckObserveDecl | undefined =
    Object.keys(ciByRepo).length > 0
      ? Object.freeze({
          observer: "telar.std/observe/github-checks/1",
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            head: Object.freeze({ $check: "head" }),
            byRepo: Object.freeze(ciByRepo),
          }),
        })
      : undefined;
  let productionObserve: CheckObserveDecl | undefined;
  if (Object.keys(endpointByProject).length > 0) {
    productionObserve = Object.freeze({
      observer: "telar.std/observe/http-status/1",
      params: Object.freeze({
        project: Object.freeze({ $check: "project" }),
        head: Object.freeze({ $check: "head" }),
        byProject: Object.freeze(endpointByProject),
      }),
    });
  } else if (Object.keys(logQueryByProject).length > 0) {
    productionObserve = Object.freeze({
      observer: "telar.std/observe/command/1",
      params: Object.freeze({
        project: Object.freeze({ $check: "project" }),
        byProject: Object.freeze(logQueryByProject),
      }),
    });
  }
  const healthObserve: CheckObserveDecl | undefined =
    Object.keys(healthByRepo).length > 0
      ? Object.freeze({
          observer: "telar.std/observe/command/1",
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            byRepo: Object.freeze(healthByRepo),
          }),
        })
      : undefined;

  return Object.freeze({
    ...(ciObserve !== undefined ? { ciObserve } : {}),
    ...(productionObserve !== undefined ? { productionObserve } : {}),
    ...(healthObserve !== undefined ? { healthObserve } : {}),
  });
}
