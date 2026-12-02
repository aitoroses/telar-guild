import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import type { GuildProjectProtocol } from "../../primitives/index.ts";
import * as configApi from "../index.ts";
import {
  EffortSchema,
  GuildConfigInputSchema,
  ProviderOptionsSchema,
  admitGuildConfig,
  areaId,
  composeProjectDraft,
  getAdmittedProject,
  getAdmittedRepo,
  isAdmittedGuildConfig,
  isAdmittedRepo,
  kindId,
  measureId,
  projectId,
  projectRoster,
  providerId,
  repoId,
  testConfig,
  testConfigInput,
  type MeasureDecl,
  type ProviderPoolConfig,
} from "../index.ts";

function constructSameClass(target: object, args: readonly unknown[]): unknown {
  const proto: unknown = Object.getPrototypeOf(target);
  const ctor: unknown =
    typeof proto === "object" && proto !== null ? Reflect.get(proto, "constructor") : undefined;
  expect(typeof ctor).toBe("function");
  return typeof ctor === "function" ? Reflect.construct(ctor, args) : undefined;
}

describe("admitGuildConfig single admission path (ADR 0050, F4, F19)", () => {
  it("admits every ProductionCheck, RepoCiConfig, RecipeCommand, ScopedSettings, and ProjectDraft shape", () => {
    const naRecipe = { _tag: "NotApplicable", reason: "not needed" } as const;
    const cmdRecipe = { _tag: "Command", command: "just check" } as const;
    const base = testConfigInput({
      projects: [
        {
          id: projectId("multi-checks"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "All four production check variants validated",
          productionReady: true,
          overrides: {
            maxReopenRounds: 1,
            maxExchangesPerConversation: 25,
            allowNoRegressionOverride: true,
            spendCapUsd: 250.5,
          },
          repos: [
            {
              id: repoId("ep"),
              remote: "git@github.com:org/ep.git",
              defaultBranch: "main",
              idealPath: "docs/ep.md",
              ci: { _tag: "Checks", requiredChecks: ["ci/ep"], workflowRef: "ci.yml" },
              productionCheck: { _tag: "Endpoint", url: "https://ep.invalid", expectStatus: 200 },
            },
            {
              id: repoId("lq"),
              remote: "git@github.com:org/lq.git",
              defaultBranch: "main",
              idealPath: "docs/lq.md",
              ci: { _tag: "NotApplicable", reason: "batch job" },
              productionCheck: {
                _tag: "LogQuery",
                source: "logs",
                query: "level:error",
                command: ["log-query", "--source", "logs"],
              },
            },
            {
              id: repoId("aj"),
              remote: "git@github.com:org/aj.git",
              defaultBranch: "main",
              idealPath: "docs/aj.md",
              productionCheck: { _tag: "AgentJudgment", instructions: "inspect staging" },
            },
            {
              id: repoId("lib"),
              remote: "git@github.com:org/lib.git",
              defaultBranch: "main",
              idealPath: "docs/lib.md",
              recipes: {
                check: cmdRecipe,
                build: naRecipe,
                lint: cmdRecipe,
                typecheck: naRecipe,
                test: naRecipe,
              },
              productionCheck: { _tag: "NotProductionReady", reason: "helper library" },
            },
          ],
        },
        {
          id: projectId("explicit-zero-kind"),
          area: areaId("platform"),
          kinds: [],
          doneWhen: "Explicit project with zero kinds",
          protocols: ["outcome"],
          productionReady: false,
          repos: [
            {
              id: repoId("standalone"),
              remote: "git@github.com:org/standalone.git",
              defaultBranch: "main",
              idealPath: "docs/ideal.md",
              recipes: {
                check: cmdRecipe,
                build: cmdRecipe,
                lint: cmdRecipe,
                typecheck: cmdRecipe,
                test: cmdRecipe,
              },
              ci: { _tag: "NotApplicable", reason: "local" },
              productionCheck: { _tag: "NotProductionReady", reason: "local tool" },
            },
          ],
        },
        {
          id: projectId("composed-two-kinds"),
          area: areaId("core"),
          kinds: [kindId("library"), kindId("cli")],
          doneWhen: "Composed preset projection",
          productionReady: false,
          repos: [
            {
              id: repoId("tool"),
              remote: "git@github.com:org/tool.git",
              defaultBranch: "main",
              idealPath: "docs/tool.md",
            },
          ],
        },
      ],
    });

    const admitted = admitGuildConfig(base);
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;
    expect(isAdmittedGuildConfig(admitted.success)).toBe(true);
    const composedProj = getAdmittedProject(admitted.success, projectId("composed-two-kinds"));
    expect(composedProj?.data.protocols).toEqual(["outcome"]);
    const toolRepo = getAdmittedRepo(
      admitted.success,
      projectId("composed-two-kinds"),
      repoId("tool"),
    );
    expect(toolRepo?.data.ci).toEqual({
      _tag: "Checks",
      requiredChecks: ["ci/check", "ci/library-pack", "ci/cli-smoke"],
    });
    expect(
      getAdmittedRepo(admitted.success, projectId("explicit-zero-kind"), repoId("standalone"))?.data
        .measures,
    ).toEqual([]);

    const baseProj = testConfigInput().projects[0];
    if (baseProj === undefined) throw new Error("missing base project");
    for (const protocols of [["conversation"], ["health"]] as const) {
      const noOutcomeProto = admitGuildConfig(
        testConfigInput({ projects: [{ ...baseProj, protocols }] }),
      );
      expect(Result.isFailure(noOutcomeProto), protocols[0]).toBe(true);
      if (Result.isFailure(noOutcomeProto)) {
        expect(noOutcomeProto.failure).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              stage: "semantic",
              code: "MissingOutcomeProtocol",
              path: ["projects", 0, "protocols"],
            }),
          ]),
        );
      }
    }
  });

  it("refuses a repo measure without a direction, with a fix that names better", () => {
    const base = testConfigInput();
    const withMeasure = (measure: Readonly<Record<string, unknown>>) => ({
      ...base,
      projects: [
        {
          ...base.projects[0],
          repos: [{ ...base.projects[0]?.repos[0], measures: [measure] }],
        },
      ],
    });
    const path = ["projects", 0, "repos", 0, "measures", 0, "better"];
    for (const [measure, code] of [
      [{ id: "lint-warnings", unit: "warnings" }, "MissingField"],
      [{ id: "lint-warnings", unit: "warnings", better: "sideways" }, "InvalidValue"],
    ] as const) {
      const res = admitGuildConfig(withMeasure(measure));
      expect(Result.isFailure(res), code).toBe(true);
      if (Result.isFailure(res)) {
        const problem = res.failure.find((e) => e.path.join(".") === path.join("."));
        expect(problem?.code).toBe(code);
        expect(problem?.fix).toContain('"lower" or "higher"');
      }
    }
    const ok = admitGuildConfig(
      withMeasure({ id: "lint-warnings", unit: "warnings", better: "lower" }),
    );
    expect(Result.isSuccess(ok)).toBe(true);
  });

  it("rejects non-object roots and excess unknown keys at every nesting level including areas.roles", () => {
    for (const root of [null, 42, "str", [], new Date()]) {
      const r = admitGuildConfig(root);
      expect(Result.isFailure(r)).toBe(true);
      if (Result.isFailure(r)) expect(r.failure[0]?.code).toBe("InvalidRoot");
    }

    const base = testConfigInput();
    const cases: readonly [unknown, readonly (string | number)[]][] = [
      [{ ...base, extraRoot: 1 }, ["extraRoot"]],
      [
        { ...base, defaults: { ...base.defaults, extraDefault: true } },
        ["defaults", "extraDefault"],
      ],
      [
        { ...base, defaults: { ...base.defaults, maxOpenProposals: 5 } },
        ["defaults", "maxOpenProposals"],
      ],
      [{ ...base, areas: [{ id: "core", folder: "areas/core" }] }, ["areas", 0, "folder"]],
      [{ ...base, areas: [{ id: "core", roles: ["hub"] }] }, ["areas", 0, "roles"]],
      [
        {
          ...base,
          projects: [
            {
              ...base.projects[0],
              repos: [
                {
                  ...base.projects[0]?.repos[0],
                  measures: [{ id: "lint-warnings", producer: "lint", unit: "warnings" }],
                },
              ],
            },
          ],
        },
        ["projects", 0, "repos", 0, "measures", 0, "producer"],
      ],
      [
        {
          ...base,
          providerPool: {
            ...base.providerPool,
            roles: {
              ...base.providerPool?.roles,
              hub: [{ provider: "provider-a", model: "model-v1", effort: "medium" }],
            },
          },
        },
        ["providerPool", "roles", "hub"],
      ],
      [
        {
          ...base,
          providerPool: {
            ...base.providerPool,
            default: [{ ...base.providerPool?.default?.[0], extraCand: 1 }],
          },
        },
        ["providerPool", "default", 0, "extraCand"],
      ],
      [
        { ...base, projects: [{ ...base.projects[0], extraProj: 1 }] },
        ["projects", 0, "extraProj"],
      ],
      [
        {
          ...base,
          projects: [
            { ...base.projects[0], repos: [{ ...base.projects[0]?.repos[0], extraRepo: 1 }] },
          ],
        },
        ["projects", 0, "repos", 0, "extraRepo"],
      ],
    ];
    for (const [bad, expectedPath] of cases) {
      const res = admitGuildConfig(bad);
      expect(Result.isFailure(res)).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure.some((e) => e.code === "UnexpectedField")).toBe(true);
        expect(res.failure.map((e) => e.path)).toContainEqual(expectedPath);
      }
    }

    const retiredRolePool = admitGuildConfig({
      ...base,
      providerPool: {
        ...base.providerPool,
        roles: {
          ...base.providerPool?.roles,
          hub: [{ provider: "provider-a", model: "model-v1", effort: "medium" }],
        },
      },
    });
    expect(Result.isFailure(retiredRolePool)).toBe(true);
    if (Result.isFailure(retiredRolePool)) {
      expect(retiredRolePool.failure[0]?.fix).toContain("chief-of-staff");
    }
    const invalidPool: ProviderPoolConfig = {
      roles: {
        // @ts-expect-error retired role names are rejected by ProviderPoolConfig
        hub: [{ provider: providerId("provider-a"), model: "model-v1", effort: "medium" }],
      },
    };
    expect(invalidPool).toBeDefined();
  });

  it("collects Stage 1 schema errors and Stage 2 semantic errors simultaneously in one pass", () => {
    const raw = {
      format: "telar-guild.config/1",
      providerPool: {
        default: [
          { provider: "provider-a", cap: 1.5 },
          { provider: "provider-a", cap: 0.8 },
        ],
      },
      areas: [{ id: "core" }],
      projects: [
        {
          id: "broken-prod",
          area: "missing-area",
          kinds: ["library"],
          doneWhen: "done",
          productionReady: true,
          repos: [
            {
              id: "only-lib",
              remote: "git@github.com:org/lib.git",
              defaultBranch: "main",
              idealPath: "docs/ideal.md",
            },
          ],
        },
      ],
    };
    const res = admitGuildConfig(raw);
    expect(Result.isFailure(res)).toBe(true);
    if (Result.isSuccess(res)) return;
    expect(res.failure).toHaveLength(3);
    expect(res.failure.map((e) => e.path)).toEqual([
      ["providerPool", "default", 0, "cap"],
      ["projects", 0, "area"],
      ["projects", 0, "productionReady"],
    ]);
    expect(res.failure[0]?.fix).toContain("(0, 1]");
    expect(res.failure[1]?.fix).toContain("core");
    expect(res.failure[2]?.code).toBe("MissingLiveProductionCheck");
  });

  it("rejects duplicate IDs and unknown allowedAreas in providerPool default and roles", () => {
    const base = testConfigInput();
    const firstProj = base.projects[0];
    const firstRepo = firstProj?.repos[0];
    if (firstProj === undefined || firstRepo === undefined) throw new Error("fixture missing");
    const dupMeasure = {
      id: measureId("lint-warnings"),
      unit: "warnings",
      better: "lower",
    } as const;
    const bad = {
      ...base,
      providerPool: {
        default: [
          {
            provider: "provider-a",
            cap: 0.5,
            allowedAreas: ["ghost-area"],
          },
        ],
        roles: {
          reviewer: [
            {
              provider: "provider-b",
              effort: "xhigh",
              allowedAreas: ["ghost-role-area"],
            },
          ],
        },
      },
      areas: [...base.areas, { id: "core" }],
      projects: [
        {
          ...firstProj,
          repos: [{ ...firstRepo, measures: [dupMeasure, dupMeasure] }, { ...firstRepo }],
        },
      ],
    };
    const res = admitGuildConfig(bad);
    expect(Result.isFailure(res)).toBe(true);
    if (Result.isSuccess(res)) return;
    const codes = res.failure.map((e) => e.code);
    expect(codes).toContain("DuplicateAreaId");
    expect(codes).toContain("UnknownArea");
    expect(codes).toContain("DuplicateRepoId");
    expect(codes).toContain("DuplicateMeasureId");
    expect(res.failure.map((e) => e.path)).toContainEqual([
      "providerPool",
      "default",
      0,
      "allowedAreas",
      0,
    ]);
    expect(res.failure.map((e) => e.path)).toContainEqual([
      "providerPool",
      "roles",
      "reviewer",
      0,
      "allowedAreas",
      0,
    ]);
  });

  it("unifies 5-level EffortSchema, ProviderOptionsSchema, deletes retired config exports, and maps caps in projectRoster", () => {
    for (const removed of [
      "AccountConfigSchema",
      "AccountId",
      "accountId",
      "RoleSeatingSchema",
      "SeatingConfigSchema",
    ]) {
      expect(removed in configApi).toBe(false);
    }

    for (const level of ["low", "medium", "high", "xhigh", "max"] as const) {
      expect(Schema.decodeUnknownSync(EffortSchema)(level)).toBe(level);
    }
    expect(() => Schema.decodeUnknownSync(ProviderOptionsSchema)({ mode: "bypass" })).not.toThrow();
    expect(() => Schema.decodeUnknownSync(ProviderOptionsSchema)({ "bad=key": "x" })).toThrow();
    expect(() => Schema.decodeUnknownSync(ProviderOptionsSchema)({ mode: "x\0y" })).toThrow();

    const badCooldown = admitGuildConfig({
      ...testConfigInput(),
      providerPool: { cooldownSeconds: 0 },
    });
    expect(Result.isFailure(badCooldown)).toBe(true);
    if (Result.isFailure(badCooldown)) {
      expect(badCooldown.failure[0]?.path).toEqual(["providerPool", "cooldownSeconds"]);
      expect(badCooldown.failure[0]?.fix).toContain("positive integer");
    }

    const admitted = testConfig({
      providerPool: {
        default: [
          { provider: providerId("provider-a"), effort: "xhigh", cap: 0.7 },
          { provider: providerId("provider-a"), effort: "max", cap: 0.2 },
          { provider: providerId("provider-b"), enabled: false },
        ],
        roles: {
          lead: [{ provider: providerId("provider-a"), cap: 0.3 }],
          builder: [
            { provider: providerId("provider-b"), cap: 0.6 },
            { provider: providerId("provider-c"), cap: 0.4 },
          ],
          reviewer: [{ provider: providerId("provider-c"), cap: 0.9 }],
        },
        cooldownSeconds: 120,
      },
    });
    expect(projectRoster(admitted)).toEqual({
      seating: {},
      caps: {
        "provider-a": 0.7,
        "provider-b": 0.6,
        "provider-c": 0.4,
      },
      spendCapUsd: 100,
    });
  });

  it("deeply freezes admitted handles and isolates them from raw input mutation (F4)", () => {
    const raw = testConfigInput();
    const mutableAreas = [...raw.areas];
    const admittedRes = admitGuildConfig({ ...raw, areas: mutableAreas });
    expect(Result.isSuccess(admittedRes)).toBe(true);
    if (Result.isFailure(admittedRes)) return;
    mutableAreas.pop();
    expect(admittedRes.success.data.areas).toHaveLength(2);

    const cfg = testConfig();
    const repo = getAdmittedRepo(cfg, projectId("demo-app"), repoId("api-service"));
    expect(repo).toBeDefined();
    if (repo === undefined) return;
    expect(Object.isFrozen(cfg)).toBe(true);
    expect(Object.isFrozen(cfg.data)).toBe(true);
    expect(Object.isFrozen(repo)).toBe(true);
    expect(Object.isFrozen(repo.data)).toBe(true);
    expect(Object.isFrozen(repo.data.measures)).toBe(true);

    // @ts-expect-error F4: admitted repo.data is deeply readonly and cannot be assigned to a writable type
    const writable: { measures: MeasureDecl[] } = repo.data;
    expect(writable).toBeDefined();
    expect(() => {
      Object.defineProperty(repo.data, "measures", { value: [] });
    }).toThrow(TypeError);
  });

  it("proves admitted handles via private registry only and refuses direct construction (F1, C3)", () => {
    expect("isAdmittedProject" in configApi).toBe(false);
    expect("MeasureProducerSchema" in configApi).toBe(false);
    const good = testConfig();
    const goodRepo = getAdmittedRepo(good, projectId("demo-app"), repoId("api-service"));
    if (goodRepo === undefined) throw new Error("missing repo");
    const invalidRaw = {
      ...good.raw,
      projects: [{ ...good.raw.projects[0], area: areaId("undeclared") }],
    };
    const fake = constructSameClass(good, [good.data, good.projects, invalidRaw]);
    expect(isAdmittedGuildConfig(fake)).toBe(false);
    expect(isAdmittedGuildConfig(Object.create(good))).toBe(false);
    expect(() => {
      Reflect.apply(getAdmittedProject, undefined, [fake, projectId("demo-app")]);
    }).toThrow(TypeError);
    expect(isAdmittedRepo(constructSameClass(goodRepo, [goodRepo.data]))).toBe(false);
  });

  it("isolates public composition results from later admissions (F4) and rejects own defaults: undefined (F5)", () => {
    const raw = testConfigInput();
    const [firstProj] = raw.projects;
    if (firstProj === undefined) throw new Error("missing project");
    const composed = composeProjectDraft(firstProj);
    expect(Result.isSuccess(composed)).toBe(true);
    if (Result.isSuccess(composed)) {
      expect(() => Object.assign(composed.success.repos[0].recipes.check, { command: "" })).toThrow(
        TypeError,
      );
    }
    const later = admitGuildConfig(raw);
    expect(Result.isSuccess(later)).toBe(true);
    if (Result.isSuccess(later)) {
      expect(later.success.projects[0]?.repos[0].data.recipes.check).toEqual({
        _tag: "Command",
        command: "just check",
      });
    }

    const withUndef = { ...raw, defaults: undefined };
    expect(
      Result.isFailure(
        Schema.decodeUnknownResult(GuildConfigInputSchema)(withUndef, {
          errors: "all",
          onExcessProperty: "error",
        }),
      ),
    ).toBe(true);
    const admitRes = admitGuildConfig(withUndef);
    expect(Result.isFailure(admitRes)).toBe(true);
    if (Result.isFailure(admitRes)) {
      expect(admitRes.failure.some((e) => e.stage === "schema" && e.path[0] === "defaults")).toBe(
        true,
      );
    }
    const { defaults: _omitted, ...withoutDefaults } = raw;
    expect(Result.isSuccess(admitGuildConfig(withoutDefaults))).toBe(true);
  });

  it("admits valid sendHook references and rejects escaping or malformed sendHook paths", () => {
    const base = testConfigInput();
    const ok = admitGuildConfig({
      ...base,
      sendHook: { module: "scenarios/config/lead-only-send-hook.ts", export: "restrictBetaToLead" },
    });
    expect(Result.isSuccess(ok)).toBe(true);
    if (Result.isSuccess(ok)) {
      expect(ok.success.data.sendHook).toEqual({
        module: "scenarios/config/lead-only-send-hook.ts",
        export: "restrictBetaToLead",
      });
    }
    for (const badHook of [
      { module: "../outside.ts", export: "fn" },
      { module: "/etc/passwd", export: "fn" },
      { module: "hooks/send.ts", export: "" },
    ]) {
      const res = admitGuildConfig({ ...base, sendHook: badHook });
      expect(Result.isFailure(res), JSON.stringify(badHook)).toBe(true);
    }
  });

  it("enforces maxReopenRounds in Int 1..2 (ADR 0009)", () => {
    const base = testConfigInput();
    for (const bad of [0, 3, 1.5]) {
      const res = admitGuildConfig({
        ...base,
        defaults: { ...base.defaults, maxReopenRounds: bad },
      });
      expect(Result.isFailure(res), String(bad)).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure.some((e) => e.path.at(-1) === "maxReopenRounds")).toBe(true);
      }
    }
    for (const ok of [1, 2]) {
      const res = admitGuildConfig({
        ...base,
        defaults: { ...base.defaults, maxReopenRounds: ok },
      });
      expect(Result.isSuccess(res), String(ok)).toBe(true);
    }
  });

  it("admits readers reviewer or full and refuses any other value with a fix", () => {
    const base = testConfigInput();
    for (const ok of ["reviewer", "full"] as const) {
      const res = admitGuildConfig({ ...base, defaults: { ...base.defaults, readers: ok } });
      expect(Result.isSuccess(res), ok).toBe(true);
    }
    const bad = admitGuildConfig({
      ...base,
      defaults: { ...base.defaults, readers: "three" },
    });
    expect(Result.isFailure(bad)).toBe(true);
    if (Result.isFailure(bad)) {
      const problem = bad.failure.find((e) => e.path.at(-1) === "readers");
      expect(problem?.fix).toBe('Set readers to "reviewer" or "full"');
    }
  });

  it("refuses unknown project protocols with exactly one UnknownProtocol error per unknown name (F32)", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    if (baseProj === undefined) throw new Error("missing base project");

    const admitted = testConfig(base);
    const admittedProtocols:
      | readonly [GuildProjectProtocol, ...GuildProjectProtocol[]]
      | undefined = admitted.projects[0]?.data.protocols;
    expect(admittedProtocols).toEqual(["outcome"]);

    const oneUnknown = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, protocols: ["outcome", "health"] }],
    });
    expect(Result.isFailure(oneUnknown)).toBe(true);
    if (Result.isFailure(oneUnknown)) {
      expect(oneUnknown.failure).toHaveLength(1);
      expect(oneUnknown.failure[0]).toEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "protocols", 1],
          code: "UnknownProtocol",
        }),
      );
      expect(oneUnknown.failure[0]?.fix).toContain("outcome");
    }

    const withUnknown = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, protocols: ["outcome", "health", "release"] }],
    });
    expect(Result.isFailure(withUnknown)).toBe(true);
    if (Result.isFailure(withUnknown)) {
      expect(withUnknown.failure).toHaveLength(2);
      expect(withUnknown.failure).toEqual([
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "protocols", 1],
          code: "UnknownProtocol",
        }),
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "protocols", 2],
          code: "UnknownProtocol",
        }),
      ]);
      expect(withUnknown.failure[0]?.fix).toContain("outcome");
      expect(withUnknown.failure[1]?.fix).toContain("outcome");
    }

    const onlyUnknown = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, protocols: ["conversation"] }],
    });
    expect(Result.isFailure(onlyUnknown)).toBe(true);
    if (Result.isFailure(onlyUnknown)) {
      expect(onlyUnknown.failure).toHaveLength(2);
      expect(onlyUnknown.failure).toEqual([
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "protocols", 0],
          code: "UnknownProtocol",
        }),
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "protocols"],
          code: "MissingOutcomeProtocol",
        }),
      ]);
      expect(onlyUnknown.failure[0]?.fix).toContain("outcome");
    }
  });

  it("refuses LogQuery without command with path and fix, and admits repo measureCommand", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");

    const missingCommand = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              productionCheck: { _tag: "LogQuery", source: "logs", query: "status=ok" },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(missingCommand)).toBe(true);
    if (Result.isFailure(missingCommand)) {
      expect(missingCommand.failure).toContainEqual(
        expect.objectContaining({
          stage: "schema",
          path: ["projects", 0, "repos", 0, "productionCheck", "command"],
          code: "MissingField",
        }),
      );
      const err = missingCommand.failure.find((e) => e.path.at(-1) === "command");
      expect(err?.fix).toContain("command");
    }

    const withMeasure = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              measureCommand: ["just", "measure"],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(withMeasure)).toBe(true);
    if (Result.isSuccess(withMeasure)) {
      expect(withMeasure.success.projects[0]?.repos[0]?.data.measureCommand).toEqual([
        "just",
        "measure",
      ]);
    }
  });

  it("refuses non-owner/name remote with CI checks, invalid Endpoint URL, and mixed Endpoint+LogQuery projects", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");

    const badRemote = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              remote: "/local/path/api",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(badRemote)).toBe(true);
    if (Result.isFailure(badRemote)) {
      expect(badRemote.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "remote"],
          code: "InvalidRepoRemote",
        }),
      );
      expect(badRemote.failure[0]?.fix).toContain("owner/repo");
    }

    const localNoCi = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              remote: "/local/path/api",
              ci: { _tag: "NotApplicable", reason: "local repo" },
              productionCheck: { _tag: "NotProductionReady", reason: "local" },
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(localNoCi)).toBe(true);

    const gitlabWithCi = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              remote: "https://gitlab.com/acme/app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(gitlabWithCi)).toBe(true);
    if (Result.isFailure(gitlabWithCi)) {
      expect(gitlabWithCi.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "remote"],
          code: "InvalidRepoRemote",
        }),
      );
    }

    const sshGithubWithCi = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              remote: "ssh://git@github.com/acme/api.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(sshGithubWithCi)).toBe(true);

    const badUrl = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              productionCheck: { _tag: "Endpoint", url: "not-a-url", expectStatus: 200 },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(badUrl)).toBe(true);
    if (Result.isFailure(badUrl)) {
      expect(badUrl.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "productionCheck", "url"],
          code: "InvalidEndpointUrl",
        }),
      );
      expect(badUrl.failure[0]?.fix).toContain("https://");
    }

    const mixedObservers = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("web"),
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("web-repo"),
              productionCheck: {
                _tag: "Endpoint",
                url: "https://web.example.invalid/health",
                expectStatus: 200,
              },
            },
          ],
        },
        {
          ...baseProj,
          id: projectId("worker"),
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("worker-repo"),
              productionCheck: {
                _tag: "LogQuery",
                source: "logs",
                query: "ok",
                command: ["log-check"],
              },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(mixedObservers)).toBe(true);
    if (Result.isFailure(mixedObservers)) {
      expect(mixedObservers.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 1, "repos", 0, "productionCheck"],
          code: "MixedProductionCheckObservers",
        }),
      );
      expect(mixedObservers.failure[0]?.fix).toContain("Endpoint");
    }
  });

  it("refuses one repo id naming different remotes across projects, and admits two projects sharing the same remote", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");

    const conflicting = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("alpha"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/alpha.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
        {
          ...baseProj,
          id: projectId("beta"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/beta.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(conflicting)).toBe(true);
    if (Result.isFailure(conflicting)) {
      expect(conflicting.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 1, "repos", 0, "id"],
          code: "DuplicateRepoId",
        }),
      );
      const err = conflicting.failure.find((e) => e.code === "DuplicateRepoId");
      expect(err?.fix.toLowerCase()).toContain("rename one of the repos");
    }

    const sharedRemote = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("alpha"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/shared.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
        {
          ...baseProj,
          id: projectId("beta"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/shared.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(sharedRemote)).toBe(true);
  });

  it("defaults omitted project.area on single-area configs and requires it on multi-area configs", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    if (baseProj === undefined) throw new Error("missing base project");
    const { area: _omitted, ...projWithoutArea } = baseProj;

    const singleArea = admitGuildConfig(
      testConfigInput({
        areas: [{ id: areaId("acme") }],
        projects: [projWithoutArea],
      }),
    );
    expect(Result.isSuccess(singleArea)).toBe(true);
    if (Result.isSuccess(singleArea)) {
      expect(singleArea.success.projects[0]?.data.area).toBe("acme");
    }

    const multiArea = admitGuildConfig(
      testConfigInput({
        areas: [{ id: areaId("web") }, { id: areaId("infra") }],
        projects: [projWithoutArea],
      }),
    );
    expect(Result.isFailure(multiArea)).toBe(true);
    if (Result.isFailure(multiArea)) {
      expect(multiArea.failure).toContainEqual(
        expect.objectContaining({
          path: ["projects", 0, "area"],
          code: "MissingField",
        }),
      );
      const err = multiArea.failure.find((e) => e.path.join(".") === "projects.0.area");
      expect(err?.fix).toContain("infra");
      expect(err?.fix).toContain("web");
    }
  });
});
