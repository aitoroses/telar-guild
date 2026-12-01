import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import {
  GUILD_DEFAULT_SETTINGS,
  admitGuildConfig,
  areaId,
  projectId,
  repoId,
  resolveSettings,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
  type SettingOrigin,
  type SettingWithOrigin,
} from "../index.ts";

describe("resolveSettings exhaustive 16-row specificity table (ADR 0007)", () => {
  it("resolves every (repo, project, area, default) combination in strict specificity order", () => {
    const rows: readonly {
      readonly hasRepo: boolean;
      readonly hasProject: boolean;
      readonly hasArea: boolean;
      readonly hasDefault: boolean;
      readonly expectedValue: number;
      readonly expectedOrigin: SettingOrigin;
    }[] = [
      {
        hasRepo: false,
        hasProject: false,
        hasArea: false,
        hasDefault: false,
        expectedValue: GUILD_DEFAULT_SETTINGS.maxExchangesPerConversation,
        expectedOrigin: "default",
      },
      {
        hasRepo: false,
        hasProject: false,
        hasArea: false,
        hasDefault: true,
        expectedValue: 10,
        expectedOrigin: "default",
      },
      {
        hasRepo: false,
        hasProject: false,
        hasArea: true,
        hasDefault: false,
        expectedValue: 20,
        expectedOrigin: "area",
      },
      {
        hasRepo: false,
        hasProject: false,
        hasArea: true,
        hasDefault: true,
        expectedValue: 20,
        expectedOrigin: "area",
      },
      {
        hasRepo: false,
        hasProject: true,
        hasArea: false,
        hasDefault: false,
        expectedValue: 30,
        expectedOrigin: "project",
      },
      {
        hasRepo: false,
        hasProject: true,
        hasArea: false,
        hasDefault: true,
        expectedValue: 30,
        expectedOrigin: "project",
      },
      {
        hasRepo: false,
        hasProject: true,
        hasArea: true,
        hasDefault: false,
        expectedValue: 30,
        expectedOrigin: "project",
      },
      {
        hasRepo: false,
        hasProject: true,
        hasArea: true,
        hasDefault: true,
        expectedValue: 30,
        expectedOrigin: "project",
      },
      {
        hasRepo: true,
        hasProject: false,
        hasArea: false,
        hasDefault: false,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
      {
        hasRepo: true,
        hasProject: false,
        hasArea: false,
        hasDefault: true,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
      {
        hasRepo: true,
        hasProject: false,
        hasArea: true,
        hasDefault: false,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
      {
        hasRepo: true,
        hasProject: false,
        hasArea: true,
        hasDefault: true,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
      {
        hasRepo: true,
        hasProject: true,
        hasArea: false,
        hasDefault: false,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
      {
        hasRepo: true,
        hasProject: true,
        hasArea: false,
        hasDefault: true,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
      {
        hasRepo: true,
        hasProject: true,
        hasArea: true,
        hasDefault: false,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
      {
        hasRepo: true,
        hasProject: true,
        hasArea: true,
        hasDefault: true,
        expectedValue: 40,
        expectedOrigin: "repo",
      },
    ];
    expect(rows).toHaveLength(16);

    for (const row of rows) {
      const base = testConfigInput();
      const proj = base.projects[0];
      const r0 = proj?.repos[0];
      if (proj === undefined || r0 === undefined) throw new Error("missing fixture");
      const { defaults: _omitted, ...baseNoDefaults } = base;
      const raw = {
        ...baseNoDefaults,
        ...(row.hasDefault ? { defaults: { maxExchangesPerConversation: 10 } } : {}),
        areas: [
          {
            id: areaId("core"),
            ...(row.hasArea ? { overrides: { maxExchangesPerConversation: 20 } } : {}),
          },
        ],
        accounts: [
          { ...base.accounts[0], allowedAreas: [areaId("core")] },
          ...base.accounts.slice(1),
        ],
        projects: [
          {
            ...proj,
            ...(row.hasProject ? { overrides: { maxExchangesPerConversation: 30 } } : {}),
            repos: [
              {
                ...r0,
                ...(row.hasRepo ? { overrides: { maxExchangesPerConversation: 40 } } : {}),
              },
              ...proj.repos.slice(1),
            ],
          },
        ],
      };
      const admitted = admitGuildConfig(raw);
      expect(Result.isSuccess(admitted)).toBe(true);
      if (Result.isFailure(admitted)) return;
      const resolved = resolveSettings(admitted.success, {
        areaId: areaId("core"),
        projectId: projectId("demo-app"),
        repoId: repoId("api-service"),
      });
      expect(resolved.maxExchangesPerConversation.value).toBe(row.expectedValue);
      expect(resolved.maxExchangesPerConversation.origin).toBe(row.expectedOrigin);
    }
  });

  it("resolves readers from a project override over the reviewer default", () => {
    const base = testConfigInput();
    const [demo, ...rest] = base.projects;
    if (demo === undefined) throw new Error("missing fixture project");
    const cfg = testConfig({ projects: [{ ...demo, overrides: { readers: "full" } }, ...rest] });
    const resolved = resolveSettings(cfg, {
      areaId: areaId("core"),
      projectId: projectId("demo-app"),
    });
    expect(resolved.readers).toEqual({ value: "full", origin: "project" });
  });

  it("resolves all six settings across scopes and enforces admitted-handle and branded-origin types", () => {
    const cfg = testConfig();
    const areaOnly = resolveSettings(cfg, { areaId: areaId("platform") });
    expect(areaOnly.maxReopenRounds).toEqual({ value: 1, origin: "area" });
    expect(areaOnly.maxExchangesPerConversation).toEqual({ value: 50, origin: "default" });
    expect(areaOnly.spendCapUsd).toEqual({ value: 100, origin: "default" });
    expect(areaOnly.readers).toEqual({ value: "reviewer", origin: "default" });

    expect(() => resolveSettings(cfg, { areaId: areaId("missing") })).toThrow(/Unknown area/);
    expect(() =>
      resolveSettings(cfg, { areaId: areaId("core"), repoId: repoId("api-service") }),
    ).toThrow(/without projectId/);
    expect(() =>
      resolveSettings(cfg, { areaId: areaId("platform"), projectId: projectId("demo-app") }),
    ).toThrow(/belongs to area/);

    // @ts-expect-error structural { value, origin } cannot forge branded SettingWithOrigin
    const forgedSetting: SettingWithOrigin<number> = { value: 2, origin: "default" };
    expect(forgedSetting).toBeDefined();

    type FreshCfg = {
      readonly data: typeof cfg.data;
      readonly projects: typeof cfg.projects;
      readonly raw: typeof cfg.raw;
    };
    type SpreadCfg = { readonly [K in keyof AdmittedGuildConfig]: AdmittedGuildConfig[K] };
    // @ts-expect-error fresh unbranded object is not assignable to AdmittedGuildConfig
    const freshNotAdmitted: FreshCfg extends AdmittedGuildConfig ? true : false = true;
    // @ts-expect-error spread copy loses ES private field and is not assignable to AdmittedGuildConfig
    const spreadNotAdmitted: SpreadCfg extends AdmittedGuildConfig ? true : false = true;
    expect([freshNotAdmitted, spreadNotAdmitted]).toEqual([true, true]);

    const proto: unknown = Object.getPrototypeOf(cfg);
    const ctor: unknown =
      typeof proto === "object" && proto !== null ? Reflect.get(proto, "constructor") : undefined;
    const directFake: unknown =
      typeof ctor === "function"
        ? Reflect.construct(ctor, [cfg.data, cfg.projects, cfg.raw])
        : undefined;
    for (const forged of [
      Object.assign({}, cfg, { data: cfg.data }),
      { data: cfg.data, projects: [], raw: cfg.raw },
      directFake,
    ]) {
      expect(() => {
        Reflect.apply(resolveSettings, undefined, [forged, { areaId: areaId("core") }]);
      }).toThrow(TypeError);
    }
  });
});
