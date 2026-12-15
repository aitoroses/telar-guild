import type { CheckObserveDecl, NetworkGrantDecl } from "telar/spec";
import {
  classifyRepoRemote,
  isAdmittedGuildConfig,
  type AdmittedGuildConfig,
} from "../config/index.ts";
import { GITHUB_MERGED_OBSERVER_ID } from "./observers/github-merged.ts";
import { GITHUB_PR_PROD_SIZE_OBSERVER_ID } from "./observers/github-pr-prod-size.ts";
import { GITHUB_RELEASE_CONTAINS_OBSERVER_ID } from "./observers/github-release-contains.ts";

export interface GuildObservers {
  readonly ciObserve?: CheckObserveDecl;
  readonly mergedObserve?: CheckObserveDecl;
  readonly releaseObserve?: CheckObserveDecl;
  readonly prodSizeObserve?: CheckObserveDecl;
  readonly productionObserve?: CheckObserveDecl;
  readonly healthObserve?: CheckObserveDecl;
  readonly instanceCaseObserve?: CheckObserveDecl;
}

/** Derives check observer declarations (`ci.green`, `github.merged`, `release.published`, `result.prod-size`, `production.seen`, `health.no-regression`) from team config. */
export function guildObservers(
  config: AdmittedGuildConfig,
  githubApi?: NetworkGrantDecl,
): GuildObservers {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("guildObservers requires an AdmittedGuildConfig from admitGuildConfig");
  }
  const ciByRepo: Record<
    string,
    {
      readonly owner: string;
      readonly name: string;
      readonly base: string;
      readonly required?: readonly string[];
      readonly requiredPrefixes?: readonly string[];
      readonly allReported?: boolean;
      readonly minChecks?: number;
      readonly exclude?: readonly string[];
    }
  > = {};
  // Both observers read only pulls merged into the default branch, so github.merged and
  // ci.green at the merge commit name the same merge.
  const mergedByRepo: Record<
    string,
    { readonly owner: string; readonly name: string; readonly base: string }
  > = {};
  const releaseByRepo: Record<
    string,
    { readonly owner: string; readonly name: string; readonly base: string }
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
      const parsed = classifyRepoRemote(repo.data.remote);
      if (parsed["_tag"] === "GitHub") {
        const repoEntry = Object.freeze({
          owner: parsed.owner,
          name: parsed.name,
          base: repo.data.defaultBranch,
        });
        mergedByRepo[repo.data.id] = repoEntry;
        if (repo.data.releases !== false) {
          releaseByRepo[repo.data.id] = repoEntry;
        }
        if (repo.data.ci["_tag"] === "Checks") {
          const ci = repo.data.ci;
          ciByRepo[repo.data.id] = Object.freeze({
            owner: parsed.owner,
            name: parsed.name,
            base: repo.data.defaultBranch,
            ...(ci.requiredChecks !== undefined
              ? { required: Object.freeze([...ci.requiredChecks]) }
              : {}),
            ...(ci.requiredPrefixes !== undefined
              ? { requiredPrefixes: Object.freeze([...ci.requiredPrefixes]) }
              : {}),
            ...(ci.allReported !== undefined ? { allReported: ci.allReported } : {}),
            ...(ci.minChecks !== undefined ? { minChecks: ci.minChecks } : {}),
            ...(ci.exclude !== undefined ? { exclude: Object.freeze([...ci.exclude]) } : {}),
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

  const customGithubEndpoint =
    githubApi !== undefined &&
    ((githubApi.scheme ?? "https") !== "https" ||
      githubApi.authority.toLowerCase() !== "api.github.com")
      ? Object.freeze({
          apiScheme: githubApi.scheme ?? "https",
          apiAuthority: githubApi.authority,
        })
      : undefined;

  const ciObserve: CheckObserveDecl | undefined =
    Object.keys(ciByRepo).length > 0
      ? Object.freeze({
          observer: "telar.std/observe/github-checks/1",
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            head: Object.freeze({ $check: "head" }),
            after: Object.freeze({ $check: "after" }),
            at: Object.freeze({ $check: "at" }),
            failOnMergeConflict: true,
            ...customGithubEndpoint,
            byRepo: Object.freeze(ciByRepo),
          }),
        })
      : undefined;
  const mergedObserve: CheckObserveDecl | undefined =
    Object.keys(mergedByRepo).length > 0
      ? Object.freeze({
          observer: GITHUB_MERGED_OBSERVER_ID,
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            head: Object.freeze({ $check: "head" }),
            ...customGithubEndpoint,
            byRepo: Object.freeze(mergedByRepo),
          }),
        })
      : undefined;
  const releaseObserve: CheckObserveDecl | undefined =
    Object.keys(releaseByRepo).length > 0
      ? Object.freeze({
          observer: GITHUB_RELEASE_CONTAINS_OBSERVER_ID,
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            head: Object.freeze({ $check: "head" }),
            ...customGithubEndpoint,
            byRepo: Object.freeze(releaseByRepo),
          }),
        })
      : undefined;
  const prodSizeObserve: CheckObserveDecl | undefined =
    Object.keys(mergedByRepo).length > 0
      ? Object.freeze({
          observer: GITHUB_PR_PROD_SIZE_OBSERVER_ID,
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            head: Object.freeze({ $check: "head" }),
            ...customGithubEndpoint,
            byRepo: Object.freeze(mergedByRepo),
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

  const instanceCaseObserve: CheckObserveDecl | undefined = config.data.federation
    ? Object.freeze({
        observer: "telar.std/observe/instance-case/1",
        params: Object.freeze({
          instance: Object.freeze({ $check: "instance" }),
          case: Object.freeze({ $check: "case" }),
          failStates: Object.freeze({ $check: "failStates" }),
        }),
      })
    : undefined;

  return Object.freeze({
    ...(ciObserve !== undefined ? { ciObserve } : {}),
    ...(mergedObserve !== undefined ? { mergedObserve } : {}),
    ...(releaseObserve !== undefined ? { releaseObserve } : {}),
    ...(prodSizeObserve !== undefined ? { prodSizeObserve } : {}),
    ...(productionObserve !== undefined ? { productionObserve } : {}),
    ...(healthObserve !== undefined ? { healthObserve } : {}),
    ...(instanceCaseObserve !== undefined ? { instanceCaseObserve } : {}),
  });
}
