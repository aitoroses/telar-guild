import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { scenario, type TelarScenarioV1 } from "telar/scenario";
import type { JsonObject, JsonValue } from "telar/spec";
import {
  admitGuildConfig,
  isAdmittedGuildConfig,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import { checkGateReleaseSpec } from "./check-gate-spec.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

function toJsonVal(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) return value.map(toJsonVal);
  if (typeof value === "object") return toJsonObj(value);
  throw new TypeError(`unsupported JSON value of type ${typeof value}`);
}

function toJsonObj(obj: object): JsonObject {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = toJsonVal(v);
  }
  return out;
}

const LEAD_SEATING = {
  lead: { provider: "provider-a", model: "model-v1", effort: "high" },
} as const;
const ONE_ACCOUNT = [{ id: "acct-a", provider: "provider-a", cap: 0.9 }] as const;

function baseCfg(
  areas: readonly Record<string, unknown>[],
  projects: readonly Record<string, unknown>[],
  accounts: readonly Record<string, unknown>[] = ONE_ACCOUNT,
): Readonly<Record<string, unknown>> {
  return { format: "telar-guild.config/1", seating: LEAD_SEATING, accounts, areas, projects };
}

function repoEntry(id: string, extra?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    id,
    remote: `git@github.com:org/${id}.git`,
    defaultBranch: "main",
    idealPath: "docs/ideal.md",
    ...extra,
  };
}

function admitFixture(raw: unknown): AdmittedGuildConfig {
  const res = admitGuildConfig(raw);
  if (Result.isFailure(res)) {
    throw new Error(`config-pack fixture failed admission: ${JSON.stringify(res.failure)}`);
  }
  return res.success;
}

const cmd = (command: string) => ({ _tag: "Command", command }) as const;
const repoRecipes = (prefix: string) => ({
  check: cmd(`just ${prefix}-check`),
  build: cmd(`just ${prefix}-build`),
  lint: cmd(`just ${prefix}-lint`),
  typecheck: cmd(`just ${prefix}-typecheck`),
  test: cmd(`just ${prefix}-test`),
});

/**
 * Story 48: each repo resolves to its own recipes. The mutant expects api-service to resolve to
 * shared-lib's recipes, so telar test proves the recipe expectation bites.
 */
function story48MultiRepo(api: "own-recipes" | "mutant-lib-recipes"): TelarScenarioV1 {
  const apiRecipes = repoRecipes("api");
  const libRecipes = repoRecipes("lib");
  const apiCi = { _tag: "Checks", requiredChecks: ["deploy-smoke"] } as const;
  const libCi = { _tag: "Checks", requiredChecks: ["library-tests"] } as const;
  const apiProd = {
    _tag: "Endpoint",
    url: "https://api.example.invalid/health",
    expectStatus: 200,
  } as const;
  const libProd = {
    _tag: "NotProductionReady",
    reason: "library has no production endpoint",
  } as const;
  const admitted = admitFixture(
    baseCfg(
      [{ id: "core" }],
      [
        {
          id: "web-platform",
          area: "core",
          kinds: ["service"],
          doneWhen: "Both repos pass checks and api-service is observed in production",
          productionReady: true,
          repos: [
            repoEntry("api-service", {
              idealPath: "docs/api-ideal.md",
              recipes: apiRecipes,
              ci: apiCi,
              productionCheck: apiProd,
            }),
            repoEntry("shared-lib", {
              idealPath: "docs/lib-ideal.md",
              recipes: libRecipes,
              ci: libCi,
              productionCheck: libProd,
            }),
          ],
        },
      ],
    ),
  );
  const own = api === "own-recipes";
  return storyScenario({
    id: scenarioId(own ? "config/multi-repo-project" : "config/multi-repo-project-swapped-recipes"),
    title: own
      ? "Story 48: production-ready project with api-service and shared-lib resolves both repos"
      : "Story 48 mutant: api-service expected to resolve to shared-lib's recipes",
    stories: [storyId("story-48")],
    origin: { kind: "plugin-config", config: admitted, spec: checkGateReleaseSpec() },
  })
    .extension(
      {
        kind: "guild.config-check",
        resolveFor: { projectId: "web-platform", repoId: "api-service" },
      },
      {
        id: "resolve-api-service",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-repo": {
              repoId: "api-service",
              idealPath: "docs/api-ideal.md",
              recipes: own ? apiRecipes : libRecipes,
              ci: apiCi,
              productionCheck: apiProd,
            },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        resolveFor: { projectId: "web-platform", repoId: "shared-lib" },
      },
      {
        id: "resolve-shared-lib",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-repo": {
              repoId: "shared-lib",
              idealPath: "docs/lib-ideal.md",
              recipes: libRecipes,
              ci: libCi,
              productionCheck: libProd,
            },
          },
        },
      },
    )
    .build();
}

function story49ComposableKinds(): TelarScenarioV1 {
  const admitted = admitFixture(
    baseCfg(
      [{ id: "tools" }],
      [
        {
          id: "composed-kit",
          area: "tools",
          kinds: ["library", "cli"],
          doneWhen: "Preset lists union-dedupe onto repo",
          productionReady: false,
          repos: [repoEntry("kit-repo", { idealPath: "docs/kit-ideal.md" })],
        },
        {
          id: "explicit-override",
          area: "tools",
          kinds: ["library", "cli"],
          doneWhen: "Explicit protocols and CI replace presets",
          protocols: ["outcome"],
          productionReady: false,
          repos: [
            repoEntry("custom-repo", {
              idealPath: "docs/custom-ideal.md",
              ci: { _tag: "Checks", requiredChecks: ["custom-only"] },
            }),
          ],
        },
      ],
    ),
  );
  return storyScenario({
    id: scenarioId("config/composable-kinds"),
    title: "Story 49: composed kinds union-dedupe lists and explicit project/repo lists replace",
    stories: [storyId("story-49")],
    origin: { kind: "plugin-config", config: admitted, spec: checkGateReleaseSpec() },
  })
    .extension(
      { kind: "guild.config-check", resolveFor: { projectId: "composed-kit", repoId: "kit-repo" } },
      {
        id: "resolve-composed-kit",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-project": {
              id: "composed-kit",
              kinds: ["library", "cli"],
              protocols: ["outcome"],
            },
            "guild.resolved-repo": {
              repoId: "kit-repo",
              ci: {
                _tag: "Checks",
                allReported: true,
                minChecks: 1,
              },
              measures: [
                { id: "lint-warnings", unit: "warnings", better: "lower" },
                { id: "typecheck-duration", unit: "ms", better: "lower" },
                { id: "cli-binary-size", unit: "bytes", better: "lower" },
              ],
            },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        resolveFor: { projectId: "explicit-override", repoId: "custom-repo" },
      },
      {
        id: "resolve-explicit-override",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-project": { id: "explicit-override", protocols: ["outcome"] },
            "guild.resolved-repo": {
              repoId: "custom-repo",
              ci: { _tag: "Checks", requiredChecks: ["custom-only"] },
            },
          },
        },
      },
    )
    .build();
}

function story50MeasureNaNeverZero(): TelarScenarioV1 {
  const admitted = admitFixture(
    baseCfg(
      [{ id: "core" }],
      [
        {
          id: "docs-proj",
          area: "core",
          kinds: ["docs"],
          doneWhen: "Docs checked",
          productionReady: false,
          repos: [repoEntry("docs")],
        },
        {
          id: "svc-proj",
          area: "core",
          kinds: ["service"],
          doneWhen: "Service live",
          productionReady: true,
          repos: [repoEntry("service")],
        },
      ],
    ),
  );
  return storyScenario({
    id: scenarioId("config/measure-na-never-zero"),
    title: "Story 50: absent measures resolve to n/a and reject 0 while declared measures accept 0",
    stories: [storyId("story-50")],
    origin: { kind: "plugin-config", config: admitted, spec: checkGateReleaseSpec() },
  })
    .extension(
      {
        kind: "guild.config-check",
        measureCheck: {
          projectId: "docs-proj",
          repoId: "docs",
          measureId: "lint-warnings",
          rawAmount: null,
          unit: "warnings",
        },
      },
      {
        id: "docs-null-is-na",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.measure-result": { ok: true, reading: { _tag: "NotApplicable" } },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        measureCheck: {
          projectId: "docs-proj",
          repoId: "docs",
          measureId: "lint-warnings",
          rawAmount: 0,
          unit: "warnings",
        },
      },
      {
        id: "docs-zero-rejected",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.measure-result": {
              ok: false,
              error: { code: "UndeclaredMeasureForRepo", repoId: "docs" },
            },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        measureCheck: {
          projectId: "svc-proj",
          repoId: "service",
          measureId: "lint-warnings",
          rawAmount: 0,
          unit: "warnings",
        },
      },
      {
        id: "service-zero-accepted",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.measure-result": {
              ok: true,
              reading: { _tag: "Value", amount: 0, unit: "warnings" },
            },
          },
        },
      },
    )
    .build();
}

function story51AreaGrouping(): TelarScenarioV1 {
  const admitted = admitFixture(
    baseCfg(
      [
        { id: "alpha", overrides: { maxReopenRounds: 1 } },
        { id: "beta", overrides: { maxReopenRounds: 2 } },
      ],
      [
        {
          id: "alpha-proj",
          area: "alpha",
          kinds: ["library"],
          doneWhen: "Alpha checks pass",
          productionReady: false,
          repos: [repoEntry("alpha-repo")],
        },
        {
          id: "beta-proj",
          area: "beta",
          kinds: ["library"],
          doneWhen: "Beta checks pass",
          productionReady: false,
          repos: [repoEntry("beta-repo")],
        },
      ],
    ),
  );
  return storyScenario({
    id: scenarioId("config/area-grouping"),
    title: "Story 51: areas group projects with area-origin settings and unknown area reports fix",
    stories: [storyId("story-51")],
    origin: { kind: "plugin-config", config: admitted, spec: checkGateReleaseSpec() },
  })
    .extension(
      { kind: "guild.config-check", resolveFor: { projectId: "alpha-proj", repoId: "alpha-repo" } },
      {
        id: "resolve-alpha-area",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-repo": { settings: { maxReopenRounds: { value: 1, origin: "area" } } },
          },
        },
      },
    )
    .extension(
      { kind: "guild.config-check", resolveFor: { projectId: "beta-proj", repoId: "beta-repo" } },
      {
        id: "resolve-beta-area",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-repo": { settings: { maxReopenRounds: { value: 2, origin: "area" } } },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: baseCfg(
          [{ id: "alpha" }, { id: "beta" }],
          [
            {
              id: "orphan",
              area: "gamma",
              kinds: ["library"],
              doneWhen: "Never admits",
              productionReady: false,
              repos: [repoEntry("orphan-repo")],
            },
          ],
        ),
      },
      {
        id: "unknown-area-reports-fix",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                path: ["projects", 0, "area"],
                code: "UnknownArea",
                fix: { $contains: "alpha, beta" },
              },
            ],
          },
        },
      },
    )
    .build();
}

function invalidMultiErrorScenario(): TelarScenarioV1 {
  return scenario({
    id: scenarioId("config/invalid-multi-error"),
    title: "Partial admission reports Stage 1 and Stage 2 errors together in one pass",
    spec: checkGateReleaseSpec(),
  })
    .config(
      toJsonObj(
        baseCfg(
          [{ id: "core" }],
          [
            {
              id: "broken-prod",
              area: "ghost-area",
              kinds: ["library"],
              doneWhen: "done",
              productionReady: true,
              repos: [repoEntry("only-lib")],
            },
          ],
          [
            { id: "acct-bad", provider: "provider-a", cap: 1.5 },
            { id: "acct-ok", provider: "provider-a", cap: 0.8 },
          ],
        ),
      ),
    )
    .extension(
      { kind: "guild.config-check" },
      {
        id: "report-stage1-and-stage2-errors",
        expect: {
          extensions: {
            "guild.config-errors": [
              { stage: "schema", path: ["accounts", 0, "cap"] },
              { stage: "semantic", path: ["projects", 0, "area"], code: "UnknownArea" },
              {
                stage: "semantic",
                path: ["projects", 0, "productionReady"],
                code: "MissingLiveProductionCheck",
              },
            ],
          },
        },
      },
    )
    .build();
}

function story48CargoProofCacheOptIn(): TelarScenarioV1 {
  const admitted = admitFixture(
    baseCfg(
      [{ id: "core" }],
      [
        {
          id: "rust-cli",
          area: "core",
          kinds: ["cli"],
          doneWhen: "Checks pass",
          productionReady: false,
          cargoProofCache: true,
          repos: [repoEntry("rust-cli")],
        },
        {
          id: "ts-lib",
          area: "core",
          kinds: ["library"],
          doneWhen: "Checks pass",
          productionReady: false,
          repos: [repoEntry("ts-lib")],
        },
      ],
    ),
  );
  return storyScenario({
    id: scenarioId("config/cargo-proof-cache-opt-in"),
    title:
      "Story 48: projects[].cargoProofCache opts a project in, leaves absent off, and rejects non-boolean values",
    stories: [storyId("story-48")],
    origin: { kind: "plugin-config", config: admitted, spec: checkGateReleaseSpec() },
  })
    .extension(
      { kind: "guild.config-check", resolveFor: { projectId: "rust-cli", repoId: "rust-cli" } },
      {
        id: "resolve-opted-in-project",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-project": { id: "rust-cli", cargoProofCache: true },
          },
        },
      },
    )
    .extension(
      { kind: "guild.config-check", resolveFor: { projectId: "ts-lib", repoId: "ts-lib" } },
      {
        id: "resolve-default-off-project",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-project": { id: "ts-lib" },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: baseCfg(
          [{ id: "core" }],
          [
            {
              id: "bad-cache-flag",
              area: "core",
              kinds: ["cli"],
              doneWhen: "Never admits",
              productionReady: false,
              cargoProofCache: "yes",
              repos: [repoEntry("bad-cache-flag")],
            },
          ],
        ),
      },
      {
        id: "reject-non-boolean-cargo-proof-cache",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "schema",
                path: ["projects", 0, "cargoProofCache"],
                code: "InvalidType",
              },
            ],
          },
        },
      },
    )
    .build();
}

export function buildConfigScenarios(): readonly NamedScenarioFile[] {
  return [
    { fileName: "01-multi-repo-project.scenario.json", scenario: story48MultiRepo("own-recipes") },
    {
      fileName: "01-multi-repo-project-swapped-recipes.scenario.json",
      scenario: story48MultiRepo("mutant-lib-recipes"),
      failsWith: "extension guild.resolved-repo value",
    },
    { fileName: "02-composable-kinds.scenario.json", scenario: story49ComposableKinds() },
    { fileName: "03-measure-na-never-zero.scenario.json", scenario: story50MeasureNaNeverZero() },
    { fileName: "04-area-grouping.scenario.json", scenario: story51AreaGrouping() },
    { fileName: "05-invalid-multi-error.scenario.json", scenario: invalidMultiErrorScenario() },
    {
      fileName: "06-cargo-proof-cache-opt-in.scenario.json",
      scenario: story48CargoProofCacheOptIn(),
    },
  ];
}

export function configScenarioPack(rawTeamConfig: unknown): readonly TelarScenarioV1[] {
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
            .config(toJsonObj(raw))
            .extension(
              { kind: "guild.config-check" },
              { expect: { extensions: { "guild.config-errors": [] } } },
            )
        : base.extension(
            { kind: "guild.config-check", rawConfig: raw },
            { expect: { extensions: { "guild.config-errors": [] } } },
          )
      ).build(),
    ];
  }

  let builder = scenario({
    id: scenarioId("config/team-config-pack"),
    title: "Team configuration admits and resolves every configured project and repo",
    spec,
  })
    .config(toJsonObj(admitted.success.raw))
    .extension(
      { kind: "guild.config-check" },
      {
        note: "admit raw team configuration",
        expect: { extensions: { "guild.config-errors": [] } },
      },
    );

  for (const project of admitted.success.projects) {
    for (const repo of project.repos) {
      builder = builder.extension(
        {
          kind: "guild.config-check",
          resolveFor: { projectId: project.data.id, repoId: repo.data.id },
        },
        {
          note: `resolve ${project.data.id}/${repo.data.id}`,
          expect: {
            extensions: {
              "guild.config-errors": [],
              "guild.resolved-project": {
                id: project.data.id,
                area: project.data.area,
                protocols: [...project.data.protocols],
              },
              "guild.resolved-repo": {
                repoId: repo.data.id,
                ...(repo.data.idealPath !== undefined ? { idealPath: repo.data.idealPath } : {}),
                ci: repo.data.ci,
                productionCheck: repo.data.productionCheck,
              },
            },
          },
        },
      );
    }
  }

  return [builder.build()];
}
