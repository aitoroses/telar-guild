import { getAdmittedProject, getAdmittedRepo } from "./admit.ts";
import {
  isAdmittedGuildConfig,
  type AdmittedGuildConfig,
  type AreaId,
  type ProjectId,
  type RepoId,
  type ResolvedSettings,
  type ScopedSettings,
  type SettingOrigin,
} from "./schema.ts";

declare const SETTING_ORIGIN_BRAND: unique symbol;

export interface SettingWithOrigin<T> {
  readonly value: T;
  readonly origin: SettingOrigin;
  readonly [SETTING_ORIGIN_BRAND]: "SettingWithOrigin";
}

export type ResolvedSettingsWithOrigins = {
  readonly [K in keyof ResolvedSettings]: SettingWithOrigin<ResolvedSettings[K]>;
};

export interface ResolveSettingsTarget {
  readonly areaId: AreaId;
  readonly projectId?: ProjectId;
  readonly repoId?: RepoId;
}

function isStamped<T>(entry: {
  readonly value: T;
  readonly origin: SettingOrigin;
}): entry is SettingWithOrigin<T> {
  return entry.origin.length > 0;
}

function stamp<T>(value: T, origin: SettingOrigin): SettingWithOrigin<T> {
  const entry = Object.freeze({ value, origin });
  if (!isStamped(entry)) throw new Error("Unreachable setting origin stamp failure");
  return entry;
}

function resolveKey<K extends keyof ResolvedSettings>(
  key: K,
  repo: ScopedSettings | undefined,
  project: ScopedSettings | undefined,
  area: ScopedSettings | undefined,
  defaults: ResolvedSettings,
): SettingWithOrigin<ResolvedSettings[K]> {
  const repoVal = repo?.[key];
  if (repoVal !== undefined) return stamp(repoVal, "repo");
  const projVal = project?.[key];
  if (projVal !== undefined) return stamp(projVal, "project");
  const areaVal = area?.[key];
  if (areaVal !== undefined) return stamp(areaVal, "area");
  return stamp(defaults[key], "default");
}

export function resolveSettings(
  config: AdmittedGuildConfig,
  target: ResolveSettingsTarget,
): ResolvedSettingsWithOrigins {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("Expected an AdmittedGuildConfig produced by admitGuildConfig");
  }
  const area = config.data.areas.find((a) => a.id === target.areaId);
  if (area === undefined) {
    throw new Error(`Unknown area "${target.areaId}" in admitted configuration`);
  }
  let projectOverrides: ScopedSettings | undefined;
  let repoOverrides: ScopedSettings | undefined;

  if (target.repoId !== undefined && target.projectId === undefined) {
    throw new Error(`Cannot resolve repo "${target.repoId}" without projectId`);
  }
  if (target.projectId !== undefined) {
    const project = getAdmittedProject(config, target.projectId);
    if (project === undefined) {
      throw new Error(`Unknown project "${target.projectId}" in admitted configuration`);
    }
    if (project.data.area !== target.areaId) {
      throw new Error(
        `Project "${target.projectId}" belongs to area "${project.data.area}", not "${target.areaId}"`,
      );
    }
    projectOverrides = project.data.overrides;
    if (target.repoId !== undefined) {
      const repo = getAdmittedRepo(config, target.projectId, target.repoId);
      if (repo === undefined) {
        throw new Error(`Unknown repo "${target.repoId}" in project "${target.projectId}"`);
      }
      repoOverrides = repo.data.overrides;
    }
  }

  const d = config.data.defaults;
  return Object.freeze({
    maxReopenRounds: resolveKey(
      "maxReopenRounds",
      repoOverrides,
      projectOverrides,
      area.overrides,
      d,
    ),
    maxOpenProposals: resolveKey(
      "maxOpenProposals",
      repoOverrides,
      projectOverrides,
      area.overrides,
      d,
    ),
    maxExchangesPerConversation: resolveKey(
      "maxExchangesPerConversation",
      repoOverrides,
      projectOverrides,
      area.overrides,
      d,
    ),
    allowNoRegressionOverride: resolveKey(
      "allowNoRegressionOverride",
      repoOverrides,
      projectOverrides,
      area.overrides,
      d,
    ),
    requireDesignReview: resolveKey(
      "requireDesignReview",
      repoOverrides,
      projectOverrides,
      area.overrides,
      d,
    ),
    spendCapUsd: resolveKey("spendCapUsd", repoOverrides, projectOverrides, area.overrides, d),
  });
}
