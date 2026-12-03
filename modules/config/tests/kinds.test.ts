import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as config from "../index.ts";
import {
  AccountCap,
  BUILT_IN_KIND_IDS,
  BUILT_IN_PROJECT_KINDS,
  PositiveFinite,
  PositiveInt,
  areaId,
  composeProjectDraft,
  defineProjectKind,
  kindId,
  measureId,
  projectId,
  repoId,
  type ProjectDraft,
} from "../index.ts";

function makeBaseDraft(overrides?: Partial<ProjectDraft>): ProjectDraft {
  return {
    id: projectId("demo-project"),
    area: areaId("core-area"),
    kinds: [kindId("library"), kindId("cli")],
    repos: [
      {
        id: repoId("main-repo"),
        remote: "git@github.com:org/main-repo.git",
        defaultBranch: "main",
        idealPath: "docs/ideal.md",
      },
    ],
    doneWhen: "All tests and checks pass",
    productionReady: false,
    ...overrides,
  };
}

describe("config schemas, opaque handle boundary, and project kind composition", () => {
  it("enforces branded IDs, numeric bounds, and hides admitted constructors", () => {
    expect(areaId("core-1")).toBe("core-1");
    for (const s of ["", "Core", "1abc", "bad_id", "has space"]) expect(() => areaId(s)).toThrow();
    for (const n of [0, -0.1, 1.001, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => Schema.decodeUnknownSync(AccountCap)(n)).toThrow();
    }
    expect([
      Schema.decodeUnknownSync(AccountCap)(0.01),
      Schema.decodeUnknownSync(AccountCap)(1),
    ]).toEqual([0.01, 1]);
    for (const n of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => Schema.decodeUnknownSync(PositiveInt)(n)).toThrow();
    }
    for (const n of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => Schema.decodeUnknownSync(PositiveFinite)(n)).toThrow();
    }
    expect(
      ["AdmittedGuildConfig", "AdmittedProject", "AdmittedRepo", "ResolvedGuildConfigSchema"].some(
        (k) => k in config,
      ),
    ).toBe(false);
  });

  it("composes built-in project kinds with union-deduped protocols, non-brittle default ci, and measures", () => {
    expect(BUILT_IN_KIND_IDS).toEqual(["service", "library", "cli", "docs", "monorepo"]);
    const composed = composeProjectDraft(makeBaseDraft());
    expect(Result.isSuccess(composed)).toBe(true);
    if (Result.isFailure(composed)) return;
    expect(composed.success.protocols).toEqual(["outcome"]);
    const repo = composed.success.repos[0];
    expect(repo.ci).toEqual({
      _tag: "Checks",
      allReported: true,
      minChecks: 1,
    });
    expect(repo.measures.map((m) => m.id)).toEqual([
      "lint-warnings",
      "typecheck-duration",
      "cli-binary-size",
    ]);
    expect(repo.productionCheck).toEqual({
      _tag: "NotProductionReady",
      reason: "cli repo is distributed as a binary",
    });

    const firstKind = defineProjectKind({
      protocols: ["outcome", "alpha"],
      recipes: repo.recipes,
      ci: repo.ci,
      productionCheck: repo.productionCheck,
    });
    const secondKind = defineProjectKind({
      protocols: ["alpha", "beta"],
    });
    const unioned = composeProjectDraft(
      makeBaseDraft({ kinds: [kindId("first"), kindId("second")] }),
      { presets: { first: firstKind, second: secondKind } },
    );
    expect(Result.isSuccess(unioned)).toBe(true);
    if (Result.isSuccess(unioned)) {
      expect(unioned.success.protocols).toEqual(["outcome", "alpha", "beta"]);
    }
  });

  it("lets explicit project and repo fields replace composed preset lists and scalars", () => {
    const customCi = { _tag: "Checks", requiredChecks: ["custom-only"] } as const;
    const customMeasures = [
      { id: measureId("custom-check"), unit: "errors", better: "lower" },
    ] as const;
    const customProd = {
      _tag: "Endpoint",
      url: "https://svc.invalid/health",
      expectStatus: 200,
    } as const;
    const draft = makeBaseDraft({
      protocols: ["conversation"],
      repos: [
        {
          id: repoId("api"),
          remote: "git@github.com:org/api.git",
          defaultBranch: "main",
          idealPath: "docs/api-ideal.md",
          ci: customCi,
          measures: customMeasures,
          productionCheck: customProd,
        },
        {
          id: repoId("helper"),
          remote: "git@github.com:org/helper.git",
          defaultBranch: "main",
          idealPath: "docs/helper-ideal.md",
        },
      ],
    });
    const composed = composeProjectDraft(draft);
    expect(Result.isSuccess(composed)).toBe(true);
    if (Result.isFailure(composed)) return;
    expect(composed.success.protocols).toEqual(["conversation"]);
    expect(composed.success.repos[0].ci).toEqual(customCi);
    expect(composed.success.repos[0].measures).toEqual(customMeasures);
    expect(composed.success.repos[0].productionCheck).toEqual(customProd);
    expect(composed.success.repos[1]?.ci).toEqual({
      _tag: "Checks",
      allReported: true,
      minChecks: 1,
    });
  });

  it("defaults omitted measures to [] when no preset or repo supplies measures (N3)", () => {
    const na = { _tag: "NotApplicable", reason: "none" } as const;
    const bare = defineProjectKind({
      protocols: ["outcome"],
      recipes: {
        check: { _tag: "Command", command: "just check" },
        build: na,
        lint: na,
        typecheck: na,
        test: na,
      },
      ci: { _tag: "NotApplicable", reason: "manual" },
      productionCheck: { _tag: "NotProductionReady", reason: "sandbox" },
    });
    const res = composeProjectDraft(makeBaseDraft({ kinds: [kindId("bare")] }), {
      presets: { bare },
    });
    expect(Result.isSuccess(res)).toBe(true);
    if (Result.isFailure(res)) return;
    expect(res.success.repos[0].measures).toEqual([]);
  });

  it("reports unknown project kinds and missing resolved fields with exact paths and fixes", () => {
    const unknownKind = composeProjectDraft(
      makeBaseDraft({ kinds: [kindId("library"), kindId("unknown-kind")] }),
      { pathPrefix: ["projects", 0] },
    );
    expect(Result.isFailure(unknownKind)).toBe(true);
    if (Result.isSuccess(unknownKind)) return;
    expect(unknownKind.failure).toEqual([
      expect.objectContaining({
        stage: "composition",
        path: ["projects", 0, "kinds", 1],
        code: "UnknownProjectKind",
      }),
    ]);
    expect(unknownKind.failure[0]?.fix).toContain("service");

    const emptyKinds = composeProjectDraft(makeBaseDraft({ kinds: [] }), {
      pathPrefix: ["projects", 2],
    });
    expect(Result.isFailure(emptyKinds)).toBe(true);
    if (Result.isSuccess(emptyKinds)) return;
    expect(emptyKinds.failure.map((e) => e.path)).toEqual([
      ["projects", 2, "protocols"],
      ["projects", 2, "repos", 0, "recipes"],
      ["projects", 2, "repos", 0, "ci"],
      ["projects", 2, "repos", 0, "productionCheck"],
    ]);

    const docsResult = composeProjectDraft(makeBaseDraft({ kinds: [kindId("docs")] }), {
      presets: BUILT_IN_PROJECT_KINDS,
    });
    expect(Result.isSuccess(docsResult)).toBe(true);
    if (Result.isFailure(docsResult)) return;
    expect(docsResult.success.repos[0].recipes.build["_tag"]).toBe("NotApplicable");
    expect(docsResult.success.repos[0].measures).toEqual([]);
    expect(docsResult.success.repos[0].docsPath).toBe("docs");

    const docsOverride = composeProjectDraft(
      makeBaseDraft({
        kinds: [kindId("docs")],
        repos: [
          {
            id: repoId("main-repo"),
            remote: "git@github.com:org/main-repo.git",
            defaultBranch: "main",
            idealPath: "docs/ideal.md",
            docsPath: "website/docs",
          },
        ],
      }),
      { presets: BUILT_IN_PROJECT_KINDS },
    );
    expect(Result.isSuccess(docsOverride)).toBe(true);
    if (Result.isSuccess(docsOverride)) {
      expect(docsOverride.success.repos[0].docsPath).toBe("website/docs");
    }

    for (const nonDocsKind of ["service", "library", "cli", "monorepo"] as const) {
      const res = composeProjectDraft(makeBaseDraft({ kinds: [kindId(nonDocsKind)] }), {
        presets: BUILT_IN_PROJECT_KINDS,
      });
      expect(Result.isSuccess(res), nonDocsKind).toBe(true);
      if (Result.isSuccess(res)) {
        expect(res.success.repos[0].docsPath, nonDocsKind).toBeUndefined();
      }
    }
  });

  it("deeply freezes composed results and presets so mutations cannot poison later compositions (F4)", () => {
    const first = composeProjectDraft(makeBaseDraft({ kinds: [kindId("service")] }));
    expect(Result.isSuccess(first)).toBe(true);
    if (Result.isFailure(first)) return;
    expect(() => {
      Object.assign(first.success.repos[0].recipes.check, { command: "" });
    }).toThrow(TypeError);

    const second = composeProjectDraft(makeBaseDraft({ kinds: [kindId("service")] }));
    expect(Result.isSuccess(second)).toBe(true);
    if (Result.isFailure(second)) return;
    expect(second.success.repos[0].recipes.check).toEqual({
      _tag: "Command",
      command: "just check",
    });

    const mutableProtocols = ["outcome"];
    const customPreset = defineProjectKind({
      protocols: mutableProtocols,
      recipes: {
        check: { _tag: "Command", command: "just check" },
        build: { _tag: "Command", command: "just build" },
        lint: { _tag: "Command", command: "just lint" },
        typecheck: { _tag: "Command", command: "just typecheck" },
        test: { _tag: "Command", command: "just test" },
      },
      ci: { _tag: "NotApplicable", reason: "local" },
      productionCheck: { _tag: "NotProductionReady", reason: "local" },
    });
    mutableProtocols.push("mutated-after-define");
    const customRes = composeProjectDraft(makeBaseDraft({ kinds: [kindId("custom")] }), {
      presets: { custom: customPreset },
    });
    expect(Result.isSuccess(customRes)).toBe(true);
    if (Result.isFailure(customRes)) return;
    expect(customRes.success.protocols).toEqual(["outcome"]);
  });

  it("uses allReported: true, minChecks: 1 for every built-in kind with zero fake ci/check defaults and merges custom Checks selectors", () => {
    for (const id of BUILT_IN_KIND_IDS) {
      const composed = composeProjectDraft(makeBaseDraft({ kinds: [id] }));
      expect(Result.isSuccess(composed), id).toBe(true);
      if (Result.isSuccess(composed)) {
        expect(composed.success.repos[0].ci, id).toEqual({
          _tag: "Checks",
          allReported: true,
          minChecks: 1,
        });
      }
    }

    const baseRecipes = composeProjectDraft(makeBaseDraft({ kinds: [kindId("service")] }));
    if (Result.isFailure(baseRecipes)) throw new Error("expected service composition");
    const recipes = baseRecipes.success.repos[0].recipes;
    const prod = { _tag: "NotProductionReady", reason: "test" } as const;

    const k1 = defineProjectKind({
      protocols: ["outcome"],
      recipes,
      productionCheck: prod,
      ci: {
        _tag: "Checks",
        requiredChecks: ["lint"],
        requiredPrefixes: ["test / "],
        allReported: true,
        minChecks: 1,
        exclude: ["flaky-a"],
      },
    });
    const k2 = defineProjectKind({
      ci: {
        _tag: "Checks",
        requiredChecks: ["lint", "typecheck"],
        requiredPrefixes: ["build / "],
        allReported: true,
        minChecks: 3,
        exclude: ["flaky-b"],
      },
    });
    const merged = composeProjectDraft(makeBaseDraft({ kinds: [kindId("k1"), kindId("k2")] }), {
      presets: { k1, k2 },
    });
    expect(Result.isSuccess(merged)).toBe(true);
    if (Result.isSuccess(merged)) {
      expect(merged.success.repos[0].ci).toEqual({
        _tag: "Checks",
        requiredChecks: ["lint", "typecheck"],
        requiredPrefixes: ["test / ", "build / "],
        allReported: true,
        minChecks: 3,
        exclude: ["flaky-a", "flaky-b"],
      });
    }
  });
});
