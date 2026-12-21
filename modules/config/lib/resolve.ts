import {
  getAdmittedProject,
  getAdmittedRepo,
  isAdmittedGuildConfig,
  type AdmittedGuildConfig,
} from "./admit.ts";
import type {
  AreaId,
  ImprovementSettings,
  ProjectId,
  RepoId,
  ResolvedSettings,
  ScopedSettings,
  SettingOrigin,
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
  const retro = resolveKey("retro", undefined, projectOverrides, area.overrides, d);
  const garden = resolveKey("garden", undefined, projectOverrides, area.overrides, d);
  const improvements = resolveKey("improvements", undefined, projectOverrides, area.overrides, d);
  return Object.freeze({
    ...(retro.value !== undefined ? { retro } : {}),
    ...(garden.value !== undefined ? { garden } : {}),
    ...(improvements.value !== undefined ? { improvements } : {}),
    maxReopenRounds: resolveKey(
      "maxReopenRounds",
      repoOverrides,
      projectOverrides,
      area.overrides,
      d,
    ),
    readers: resolveKey("readers", repoOverrides, projectOverrides, area.overrides, d),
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
    spendCapUsd: resolveKey("spendCapUsd", repoOverrides, projectOverrides, area.overrides, d),
  });
}

export interface ImprovementPolicy {
  readonly project: string;
  readonly area: string;
  readonly approval: "user" | "tiered";
  readonly retro?: Exclude<ImprovementSettings["retro"], boolean | undefined> & {
    readonly maxProposals: number;
  };
  readonly garden?: Exclude<ImprovementSettings["garden"], boolean | undefined> & {
    readonly maxProposals: number;
  };
}

/** Normalize shorthand once. Explicit schedules keep their original cadence. */
export function improvementPolicies(config: AdmittedGuildConfig): readonly ImprovementPolicy[] {
  return config.projects.flatMap(({ data }) => {
    const settings = resolveSettings(config, { projectId: data.id, areaId: data.area });
    const retro = settings.retro?.value === true ? {} : settings.retro?.value;
    const garden = settings.garden?.value === true ? {} : settings.garden?.value;
    if (!retro && !garden) return [];
    return [
      {
        project: data.id,
        area: data.area,
        approval: settings.improvements?.value?.approval ?? "user",
        ...(retro
          ? {
              retro: {
                maxProposals: 5,
                interviews: true,
                ...(retro.cadence ? {} : { everyOutcomes: 5 }),
                ...retro,
              },
            }
          : {}),
        ...(garden
          ? {
              garden: {
                maxProposals: 5,
                ...(garden.weeds || garden.rotation ? {} : { everyOutcomes: 10 }),
                ...garden,
              },
            }
          : {}),
      },
    ];
  });
}
