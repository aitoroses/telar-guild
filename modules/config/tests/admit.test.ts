import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import type { GuildProjectProtocol } from "../../primitives/index.ts";
import * as configApi from "../index.ts";
import {
  GuildConfigInputSchema,
  accountId,
  admitGuildConfig,
  areaId,
  cargoTargetCache,
  composeProjectDraft,
  getAdmittedProject,
  getAdmittedRepo,
  isAdmittedGuildConfig,
  isAdmittedRepo,
  kindId,
  measureId,
  projectId,
  providerId,
  repoId,
  testConfig,
  testConfigInput,
  type MeasureDecl,
  type SeatingConfig,
} from "../index.ts";

function constructSameClass(target: object, args: readonly unknown[]): unknown {
  const proto: unknown = Object.getPrototypeOf(target);
  const ctor: unknown =
    typeof proto === "object" && proto !== null ? Reflect.get(proto, "constructor") : undefined;
  expect(typeof ctor).toBe("function");
  return typeof ctor === "function" ? Reflect.construct(ctor, args) : undefined;
}

function boundedBuilderRule(maxEstimatedLines: unknown) {
  return {
    match: { role: "builder", maxEstimatedLines },
    prefer: { account: accountId("account-primary") },
  };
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
      allReported: true,
      minChecks: 1,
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
          seating: {
            ...base.seating,
            hub: { provider: "provider-a", model: "model-v1", effort: "medium" },
          },
        },
        ["seating", "hub"],
      ],
      [
        { ...base, accounts: [{ ...base.accounts[0], extraAcct: 1 }] },
        ["accounts", 0, "extraAcct"],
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

    const retiredSeating = admitGuildConfig({
      ...base,
      seating: {
        ...base.seating,
        hub: { provider: "provider-a", model: "model-v1", effort: "medium" },
      },
    });
    expect(Result.isFailure(retiredSeating)).toBe(true);
    if (Result.isFailure(retiredSeating)) {
      expect(retiredSeating.failure[0]?.fix).toContain("chief-of-staff");
    }
    const invalidSeating: SeatingConfig = {
      // @ts-expect-error retired role names are rejected by SeatingConfig
      hub: { provider: "provider-a", model: "model-v1", effort: "medium" },
    };
    expect(invalidSeating).toBeDefined();
  });

  it("collects Stage 1 schema errors and Stage 2 semantic errors simultaneously in one pass", () => {
    const raw = {
      format: "telar-guild.config/1",
      seating: {
        lead: { provider: "provider-a", model: "m1", effort: "high" },
      },
      accounts: [
        { id: "acct-bad", provider: "provider-a", cap: 1.5 },
        { id: "acct-ok", provider: "provider-a", cap: 0.8 },
      ],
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
      ["accounts", 0, "cap"],
      ["projects", 0, "area"],
      ["projects", 0, "productionReady"],
    ]);
    expect(res.failure[1]?.fix).toContain("core");
    expect(res.failure[2]?.code).toBe("MissingLiveProductionCheck");
  });

  it("rejects duplicate IDs, missing provider accounts, and unknown account allowedAreas", () => {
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
      seating: {
        ...base.seating,
        reviewer: { provider: "provider-missing", model: "m", effort: "low" },
      },
      accounts: [
        ...base.accounts,
        {
          id: "account-primary",
          provider: "provider-a",
          cap: 0.5,
          allowedAreas: ["ghost-area"],
        },
      ],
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
    expect(codes).toContain("DuplicateAccountId");
    expect(codes).toContain("UnknownArea");
    expect(codes).toContain("MissingProviderAccount");
    expect(codes).toContain("DuplicateRepoId");
    expect(codes).toContain("DuplicateMeasureId");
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

  it("refuses a repo id shared across projects with different measureCommand settings", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");
    type Measure = readonly [string, ...string[]] | undefined;
    const admitShared = (alpha: Measure, beta: Measure) =>
      admitGuildConfig({
        ...base,
        projects: [
          { id: "alpha", measure: alpha },
          { id: "beta", measure: beta },
        ].map(({ id, measure }) => ({
          ...baseProj,
          id: projectId(id),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("shared-lib"),
              remote: "git@github.com:org/shared-lib.git",
              productionCheck: { _tag: "NotProductionReady" as const, reason: "test" },
              ...(measure === undefined ? {} : { measureCommand: measure }),
            },
          ],
        })),
      });
    const expectConflict = (alpha: Measure, beta: Measure, reason: string) => {
      const admitted = admitShared(alpha, beta);
      expect(Result.isFailure(admitted)).toBe(true);
      if (Result.isFailure(admitted)) {
        expect(admitted.failure).toEqual([
          {
            stage: "semantic",
            path: ["projects", 1, "repos", 0, "measureCommand"],
            code: "ConflictingRepoMeasureCommand",
            reason,
            fix: 'Set the same measureCommand on repo "shared-lib" in projects "alpha" and "beta", or remove it from both',
          },
        ]);
      }
    };

    expectConflict(
      ["just", "measure"],
      undefined,
      'Repo "shared-lib" is declared by project "alpha" with measureCommand ["just","measure"] and by project "beta" with measureCommand none',
    );
    expectConflict(
      undefined,
      ["just", "measure"],
      'Repo "shared-lib" is declared by project "alpha" with measureCommand none and by project "beta" with measureCommand ["just","measure"]',
    );
    expectConflict(
      ["just", "measure"],
      ["just", "measure-fast"],
      'Repo "shared-lib" is declared by project "alpha" with measureCommand ["just","measure"] and by project "beta" with measureCommand ["just","measure-fast"]',
    );
    expect(Result.isSuccess(admitShared(["just", "measure"], ["just", "measure"]))).toBe(true);
    expect(Result.isSuccess(admitShared(undefined, undefined))).toBe(true);
  });

  it("defaults omitted project.area on single-area configs and requires it on multi-area configs", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    if (baseProj === undefined) throw new Error("missing base project");
    const { area: _omitted, ...projWithoutArea } = baseProj;

    const singleArea = admitGuildConfig({
      ...base,
      accounts: base.accounts.map(({ allowedAreas: _a, ...rest }) => rest),
      areas: [{ id: areaId("acme") }],
      projects: [projWithoutArea],
    });
    expect(Result.isSuccess(singleArea)).toBe(true);
    if (Result.isSuccess(singleArea)) {
      expect(singleArea.success.projects[0]?.data.area).toBe("acme");
    }

    const multiArea = admitGuildConfig({
      ...base,
      accounts: base.accounts.map(({ allowedAreas: _a, ...rest }) => rest),
      areas: [{ id: areaId("web") }, { id: areaId("infra") }],
      projects: [projWithoutArea],
    });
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

  it("admits extended accounts[] (5-level effort, providerOptions, enabled) and scoped routing[]", () => {
    const base = testConfigInput();
    const res = admitGuildConfig({
      ...base,
      accounts: [
        {
          id: accountId("account-primary"),
          provider: providerId("provider-a"),
          defaultModel: "model-opus",
          defaultEffort: "xhigh",
          providerOptions: { mode: "bypassPermissions", profile: "strict" },
          cap: 0.9,
          allowedAreas: [areaId("core"), areaId("platform")],
          enabled: true,
        },
        {
          id: accountId("account-backup"),
          provider: providerId("provider-b"),
          defaultModel: "model-sonnet",
          defaultEffort: "max",
          cap: 0.5,
          enabled: false,
        },
      ],
      routing: [
        {
          match: {},
          prefer: { account: accountId("account-primary") },
          fallback: [{ account: accountId("account-backup"), model: "model-fast", effort: "low" }],
        },
        {
          match: { area: areaId("core"), role: "architect" },
          prefer: { account: accountId("account-primary"), model: "model-opus", effort: "max" },
        },
        {
          match: { project: projectId("demo-app"), topicKind: "subject", role: "builder" },
          prefer: { account: accountId("account-primary"), effort: "xhigh" },
          fallback: [{ account: accountId("account-backup") }],
        },
      ],
    });
    expect(Result.isSuccess(res)).toBe(true);
    if (Result.isSuccess(res)) {
      expect(res.success.data.accounts[0]?.providerOptions).toEqual({
        mode: "bypassPermissions",
        profile: "strict",
      });
      expect(res.success.data.accounts[0]?.defaultEffort).toBe("xhigh");
      expect(res.success.data.accounts[1]?.defaultEffort).toBe("max");
      expect(res.success.data.accounts[1]?.enabled).toBe(false);
      expect(res.success.data.routing).toHaveLength(3);
    }
  });

  it("rejects prototype-polluting and invalid keys in accounts[].providerOptions with InvalidValue", () => {
    const base = testConfigInput();
    const acct0 = base.accounts[0];
    if (acct0 === undefined) throw new Error("missing base account");

    const nonEnumProto: Record<string, string> = {};
    Object.defineProperty(nonEnumProto, "__proto__", { value: "x" });
    const nonEnumCtor: Record<string, string> = {};
    Object.defineProperty(nonEnumCtor, "constructor", { value: "x" });
    const nonEnumPrototype: Record<string, string> = {};
    Object.defineProperty(nonEnumPrototype, "prototype", { value: "x" });

    const cases: readonly (readonly [string, unknown])[] = [
      ["__proto__ via JSON.parse", JSON.parse('{"__proto__":"evil","mode":"ok"}')],
      ["__proto__ via computed key", { ["__proto__"]: "evil" }],
      ["non-enumerable __proto__", nonEnumProto],
      ["non-enumerable constructor", nonEnumCtor],
      ["non-enumerable prototype", nonEnumPrototype],
      ["constructor", { constructor: "evil" }],
      ["prototype", { prototype: "evil" }],
      ["key with =", { "bad=key": "val" }],
      ["key with whitespace", { "bad key": "val" }],
    ];

    for (const [label, providerOptions] of cases) {
      const res = admitGuildConfig({
        ...base,
        accounts: [{ ...acct0, providerOptions }, ...base.accounts.slice(1)],
      });
      expect(Result.isFailure(res), label).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure, label).toContainEqual(
          expect.objectContaining({
            stage: "schema",
            path: ["accounts", 0, "providerOptions"],
            code: "InvalidValue",
          }),
        );
        const err = res.failure.find(
          (e) => e.path.join(".") === "accounts.0.providerOptions" && e.code === "InvalidValue",
        );
        expect(err?.fix, label).toContain("__proto__");
      }
    }
  });

  it("rejects unknown routing accounts, undeclared scopes, duplicate match scopes, and allowedAreas violations with exact paths", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    if (baseProj === undefined) throw new Error("missing base project");

    // 1. Unknown accounts (prefer and fallback), undeclared area and project, duplicate match scope
    const badRefs = admitGuildConfig({
      ...base,
      routing: [
        {
          match: {},
          prefer: { account: accountId("ghost-primary") },
          fallback: [
            { account: accountId("account-backup") },
            { account: accountId("ghost-fallback") },
          ],
        },
        {
          match: {},
          prefer: { account: accountId("account-primary") },
        },
        {
          match: { area: areaId("missing-area"), project: projectId("missing-project") },
          prefer: { account: accountId("account-primary") },
        },
      ],
    });
    expect(Result.isFailure(badRefs)).toBe(true);
    if (Result.isFailure(badRefs)) {
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "prefer", "account"],
          code: "UnknownAccount",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "fallback", 1, "account"],
          code: "UnknownAccount",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "match"],
          code: "DuplicateRoutingScope",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 2, "match", "area"],
          code: "UnknownArea",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 2, "match", "project"],
          code: "UnknownProject",
        }),
      );
    }

    // 2. Duplicate partial scope independent of property order
    const dupOrder = admitGuildConfig({
      ...base,
      routing: [
        {
          match: { area: areaId("core"), role: "architect" },
          prefer: { account: accountId("account-primary") },
        },
        {
          match: { role: "architect", area: areaId("core") },
          prefer: { account: accountId("account-backup") },
        },
      ],
    });
    expect(Result.isFailure(dupOrder)).toBe(true);
    if (Result.isFailure(dupOrder)) {
      expect(dupOrder.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "match"],
          code: "DuplicateRoutingScope",
        }),
      );
    }

    // 3. allowedAreas boundary check: direct match.area and inferred from match.project (explicit + single-area default)
    const restrictedAccounts = [
      {
        id: accountId("core-only"),
        provider: providerId("provider-a"),
        cap: 0.9,
        allowedAreas: [areaId("core")],
      },
      {
        id: accountId("platform-only"),
        provider: providerId("provider-b"),
        cap: 0.5,
        allowedAreas: [areaId("platform")],
      },
    ];
    const areaViolations = admitGuildConfig({
      ...base,
      accounts: restrictedAccounts,
      routing: [
        {
          // Direct match.area violation on prefer and fallback
          match: { area: areaId("platform") },
          prefer: { account: accountId("core-only") },
          fallback: [{ account: accountId("platform-only") }, { account: accountId("core-only") }],
        },
        {
          // Inferred from match.project ("demo-app" belongs to "core")
          match: { project: projectId("demo-app") },
          prefer: { account: accountId("platform-only") },
          fallback: [{ account: accountId("platform-only") }],
        },
      ],
    });
    expect(Result.isFailure(areaViolations)).toBe(true);
    if (Result.isFailure(areaViolations)) {
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "prefer", "account"],
          code: "DisallowedAccountArea",
        }),
      );
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "fallback", 1, "account"],
          code: "DisallowedAccountArea",
        }),
      );
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "prefer", "account"],
          code: "DisallowedAccountArea",
        }),
      );
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "fallback", 0, "account"],
          code: "DisallowedAccountArea",
        }),
      );
    }

    // 4. Single-area default project.area inferred for allowedAreas check (allowedAreas: [] blocks single area)
    const { area: _omitted, ...projWithoutArea } = baseProj;
    const singleAreaViolation = admitGuildConfig({
      ...base,
      areas: [{ id: areaId("acme") }],
      accounts: [
        {
          id: accountId("locked"),
          provider: providerId("provider-a"),
          cap: 0.8,
          allowedAreas: [],
        },
        {
          id: accountId("open"),
          provider: providerId("provider-b"),
          cap: 0.5,
        },
      ],
      projects: [projWithoutArea],
      routing: [
        {
          match: { project: projectId("demo-app") },
          prefer: { account: accountId("locked") },
        },
      ],
    });
    expect(Result.isFailure(singleAreaViolation)).toBe(true);
    if (Result.isFailure(singleAreaViolation)) {
      expect(singleAreaViolation.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "prefer", "account"],
          code: "DisallowedAccountArea",
        }),
      );
    }
  });

  it("admits a size-bounded builder rule beside the unbounded one and refuses a duplicate or invalid bound", () => {
    const base = testConfigInput();
    const unbounded = {
      match: { role: "builder" },
      prefer: { account: accountId("account-primary") },
    };

    const both = admitGuildConfig({ ...base, routing: [unbounded, boundedBuilderRule(150)] });
    expect(Result.isSuccess(both)).toBe(true);
    if (Result.isSuccess(both)) {
      expect(both.success.data.routing?.[1]?.match.maxEstimatedLines).toBe(150);
    }

    const dup = admitGuildConfig({
      ...base,
      routing: [unbounded, boundedBuilderRule(150), boundedBuilderRule(150)],
    });
    expect(Result.isFailure(dup)).toBe(true);
    if (Result.isFailure(dup)) {
      expect(dup.failure).toContainEqual(
        expect.objectContaining({ path: ["routing", 2, "match"], code: "DuplicateRoutingScope" }),
      );
    }

    for (const [label, value, code] of [
      ["negative", -1, "InvalidValue"],
      ["fractional", 1.5, "InvalidValue"],
      ["non-numeric", "150", "InvalidType"],
    ] as const) {
      const res = admitGuildConfig({ ...base, routing: [boundedBuilderRule(value)] });
      expect(Result.isFailure(res), label).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure, label).toContainEqual(
          expect.objectContaining({
            path: ["routing", 0, "match", "maxEstimatedLines"],
            code,
            fix: "Set maxEstimatedLines to a non-negative integer",
          }),
        );
      }
    }
  });

  it("admits workspaceCacheFiles presets, rejects unsafe paths, seat-dir overlaps, and prefix/content conflicts", () => {
    expect(cargoTargetCache()).toEqual({
      path: ".cargo/config.toml",
      content: '[build]\ntarget-dir = "{{cache}}/cargo-target"\n',
    });
    expect("pnpmStoreCache" in configApi).toBe(false);

    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    // Valid preset + custom file on one repo
    const customCache = { path: ".tool-cache.json", content: '{"dir":"{{cache}}/tool"}\n' };
    const valid = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              workspaceCacheFiles: [cargoTargetCache(), customCache],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(valid)).toBe(true);
    if (Result.isSuccess(valid)) {
      expect(valid.success.projects[0]?.repos[0]?.data.workspaceCacheFiles).toEqual([
        cargoTargetCache(),
        customCache,
      ]);
    }

    // Unsafe paths refused at schema stage
    for (const badPath of [
      "",
      ".",
      "./foo",
      "../outside.toml",
      "a/../b",
      "/etc/passwd",
      ".cargo/",
      ".cargo\\config.toml",
      ".cargo/\0config.toml",
      ".cargo/\nconfig.toml",
      ".cargo/\u0085config.toml",
      " .cargo/config.toml",
    ]) {
      const bad = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                workspaceCacheFiles: [{ path: badPath, content: "x=1\n" }],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(bad), JSON.stringify(badPath)).toBe(true);
      if (Result.isFailure(bad)) {
        expect(bad.failure, JSON.stringify(badPath)).toContainEqual(
          expect.objectContaining({
            stage: "schema",
            path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 0, "path"],
            code: "InvalidValue",
          }),
        );
      }
    }

    // Managed seat directory paths refused at semantic stage
    for (const seatPath of ["s-000001", "s-000001/repo/.cargo/config.toml"]) {
      const seatOverlap = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                workspaceCacheFiles: [{ path: seatPath, content: "x=1\n" }],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(seatOverlap), seatPath).toBe(true);
      if (Result.isFailure(seatOverlap)) {
        expect(seatOverlap.failure, seatPath).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 0, "path"],
            code: "InvalidValue",
          }),
        );
      }
    }

    // Conflict within the same repo (same path, different content)
    const intraConflict = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              workspaceCacheFiles: [
                { path: ".tool-cache.json", content: '{"dir":"/a"}\n' },
                { path: ".tool-cache.json", content: '{"dir":"/b"}\n' },
              ],
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(intraConflict)).toBe(true);
    if (Result.isFailure(intraConflict)) {
      expect(intraConflict.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 1, "path"],
          code: "ConflictingWorkspaceCacheFile",
        }),
      );
    }

    // Structural file/directory prefix conflicts in both orders (intra-repo and cross-repo)
    for (const pair of [
      [".cargo", ".cargo/config.toml"],
      [".cargo/config.toml", ".cargo"],
    ] as const) {
      const intraPrefix = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                workspaceCacheFiles: [
                  { path: pair[0], content: "a\n" },
                  { path: pair[1], content: "b\n" },
                ],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(intraPrefix), `intra ${pair.join(" -> ")}`).toBe(true);
      if (Result.isFailure(intraPrefix)) {
        expect(intraPrefix.failure).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 1, "path"],
            code: "ConflictingWorkspaceCacheFile",
          }),
        );
      }

      const crossPrefix = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                id: repoId("repo-a"),
                remote: "git@github.com:org/repo-a.git",
                workspaceCacheFiles: [{ path: pair[0], content: "a\n" }],
              },
              {
                ...baseRepo,
                id: repoId("repo-b"),
                remote: "git@github.com:org/repo-b.git",
                workspaceCacheFiles: [{ path: pair[1], content: "b\n" }],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(crossPrefix), `cross ${pair.join(" -> ")}`).toBe(true);
      if (Result.isFailure(crossPrefix)) {
        expect(crossPrefix.failure).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 1, "workspaceCacheFiles", 0, "path"],
            code: "ConflictingWorkspaceCacheFile",
          }),
        );
      }
    }

    // Non-segment prefix (.cargo vs .cargo-other/config.toml) is allowed
    const nonSegmentPrefix = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              workspaceCacheFiles: [
                { path: ".cargo", content: "a\n" },
                { path: ".cargo-other/config.toml", content: "b\n" },
              ],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(nonSegmentPrefix)).toBe(true);

    // Conflict across two distinct repos both using {{cache}} for the same path
    const crossRepoCacheConflict = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              id: repoId("rust-a"),
              remote: "git@github.com:org/rust-a.git",
              workspaceCacheFiles: [cargoTargetCache()],
            },
            {
              ...baseRepo,
              id: repoId("rust-b"),
              remote: "git@github.com:org/rust-b.git",
              workspaceCacheFiles: [cargoTargetCache()],
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(crossRepoCacheConflict)).toBe(true);
    if (Result.isFailure(crossRepoCacheConflict)) {
      expect(crossRepoCacheConflict.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 1, "workspaceCacheFiles", 0, "path"],
          code: "ConflictingWorkspaceCacheFile",
        }),
      );
    }

    // Allowed: two distinct repos with identical repo-independent template (no {{cache}})
    const sharedStatic = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              id: repoId("web-a"),
              remote: "git@github.com:org/web-a.git",
              workspaceCacheFiles: [{ path: ".tool-cache.json", content: '{"offline":true}\n' }],
            },
            {
              ...baseRepo,
              id: repoId("web-b"),
              remote: "git@github.com:org/web-b.git",
              workspaceCacheFiles: [{ path: ".tool-cache.json", content: '{"offline":true}\n' }],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(sharedStatic)).toBe(true);

    // Allowed: same repo.id shared across two projects with identical cargoTargetCache()
    const sharedSameRepo = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("proj-a"),
          repos: [{ ...baseRepo, workspaceCacheFiles: [cargoTargetCache()] }],
        },
        {
          ...baseProj,
          id: projectId("proj-b"),
          repos: [{ ...baseRepo, workspaceCacheFiles: [cargoTargetCache()] }],
        },
      ],
    });
    expect(Result.isSuccess(sharedSameRepo)).toBe(true);
  });

  it("admits flexible RepoCiConfig selectors and refuses empty selectors or minChecks without allReported", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    const withCi = (ci: unknown) =>
      admitGuildConfig({
        ...base,
        projects: [{ ...baseProj, repos: [{ ...baseRepo, ci }] }],
      });

    // Valid forms
    expect(Result.isSuccess(withCi({ _tag: "Checks", requiredPrefixes: ["test / "] }))).toBe(true);
    expect(Result.isSuccess(withCi({ _tag: "Checks", allReported: true }))).toBe(true);
    expect(
      Result.isSuccess(
        withCi({
          _tag: "Checks",
          requiredChecks: ["lint"],
          requiredPrefixes: ["build / "],
          allReported: true,
          minChecks: 2,
          exclude: ["flaky-job"],
        }),
      ),
    ).toBe(true);

    // Invalid: no selector at all
    const emptyChecks = withCi({ _tag: "Checks" });
    expect(Result.isFailure(emptyChecks)).toBe(true);
    if (Result.isFailure(emptyChecks)) {
      expect(emptyChecks.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "ci"],
          code: "InvalidValue",
        }),
      );
    }

    // Invalid: allReported: false with no other selector
    expect(Result.isFailure(withCi({ _tag: "Checks", allReported: false }))).toBe(true);

    // Invalid: minChecks without allReported: true
    const badMinChecks = withCi({ _tag: "Checks", requiredChecks: ["ci"], minChecks: 2 });
    expect(Result.isFailure(badMinChecks)).toBe(true);
    if (Result.isFailure(badMinChecks)) {
      expect(badMinChecks.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "ci", "minChecks"],
          code: "InvalidValue",
        }),
      );
    }

    // Invalid: minChecks < 1, empty requiredPrefixes, empty exclude entry
    expect(Result.isFailure(withCi({ _tag: "Checks", allReported: true, minChecks: 0 }))).toBe(
      true,
    );
    expect(Result.isFailure(withCi({ _tag: "Checks", requiredPrefixes: [] }))).toBe(true);
    expect(Result.isFailure(withCi({ _tag: "Checks", allReported: true, exclude: [""] }))).toBe(
      true,
    );
  });

  it("admits valid repo docsPath, defaults docs kind to 'docs', and rejects unsafe paths", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    // Opt-in docsPath on a service repo
    const explicit = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, docsPath: "docs" }] }],
    });
    expect(Result.isSuccess(explicit)).toBe(true);
    if (Result.isSuccess(explicit)) {
      expect(explicit.success.projects[0]?.repos[0]?.data.docsPath).toBe("docs");
    }

    // Nested docsPath
    const nested = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, docsPath: "packages/site/docs" }] }],
    });
    expect(Result.isSuccess(nested)).toBe(true);
    if (Result.isSuccess(nested)) {
      expect(nested.success.projects[0]?.repos[0]?.data.docsPath).toBe("packages/site/docs");
    }

    // docs project kind defaults docsPath to "docs"
    const docsKind = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          kinds: [kindId("docs")],
          productionReady: false,
          repos: [
            {
              id: baseRepo.id,
              remote: baseRepo.remote,
              defaultBranch: baseRepo.defaultBranch,
              idealPath: baseRepo.idealPath,
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(docsKind)).toBe(true);
    if (Result.isSuccess(docsKind)) {
      expect(docsKind.success.projects[0]?.repos[0]?.data.docsPath).toBe("docs");
    }

    // Unsafe paths rejected at schema stage
    for (const badPath of [
      "",
      "   ",
      " docs",
      "docs ",
      ".",
      "./docs",
      "docs/.",
      "..",
      "../docs",
      "docs/../other",
      "/docs",
      "docs/",
      "docs//api",
      "docs\\api",
      "docs\0api",
      "docs\napi",
      "docs\tapi",
      "docs\x7fapi",
      "docs\u0085api",
      "docs\u009fapi",
    ]) {
      const bad = admitGuildConfig({
        ...base,
        projects: [{ ...baseProj, repos: [{ ...baseRepo, docsPath: badPath }] }],
      });
      expect(Result.isFailure(bad), JSON.stringify(badPath)).toBe(true);
      if (Result.isFailure(bad)) {
        expect(bad.failure, JSON.stringify(badPath)).toContainEqual(
          expect.objectContaining({
            stage: "schema",
            path: ["projects", 0, "repos", 0, "docsPath"],
            code: "InvalidValue",
          }),
        );
      }
    }
  });

  it("admits optional boolean repo.releases and refuses non-boolean values", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    const omitted = admitGuildConfig(base);
    expect(Result.isSuccess(omitted)).toBe(true);
    if (Result.isSuccess(omitted)) {
      expect(omitted.success.projects[0]?.repos[0]?.data.releases).toBeUndefined();
    }

    const optOut = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, releases: false }] }],
    });
    expect(Result.isSuccess(optOut)).toBe(true);
    if (Result.isSuccess(optOut)) {
      expect(optOut.success.projects[0]?.repos[0]?.data.releases).toBe(false);
    }

    const bad = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, releases: "false" }] }],
    });
    expect(Result.isFailure(bad)).toBe(true);
    if (Result.isFailure(bad)) {
      expect(bad.failure).toContainEqual(
        expect.objectContaining({
          stage: "schema",
          path: ["projects", 0, "repos", 0, "releases"],
          code: "InvalidType",
        }),
      );
    }
  });
});
