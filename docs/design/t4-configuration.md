# T4 Design: Configuration (`telar-guild-config`)

## 1. Goal and Binding Decisions

Define the typed configuration schema for a team's `telar-guild-config`, composable project kinds as reusable presets, first-class repositories with programmable recipes and production checks, specificity resolution (`repo -> project -> area -> guild`), a field-by-field validator, honest `n/a` representation for unproduced measures, test configuration factories, and scenario-level configuration assertions. Covers User Stories 48–51.

Binding decisions implemented:

- **Three layers (agnostic package vs team config vs trail)**: `telar-proto#29` decisions 2, 4; `telar-guild` ADR 0002. Zero personal, company, account, or machine identifiers in `telar-guild`.
- **Projects, areas, and composable kinds**: `telar-proto#29` decisions 8, 41, 42; `telar-guild#1` stories 48, 49, 51; ADR 0006. A project is a config entry built from composable kinds plus overrides; an area is a field and config folder, not an extra role layer. The words `card` and `lane` are retired.
- **First-class repos and specificity resolution**: `telar-proto#29` decisions 40, 44; `telar-guild#1` story 48; ADR 0007. A project owns `1..N` repos; settings resolve strictly `repo -> project -> area -> guild default`.
- **Measure `n/a`, never zero**: `telar-proto#29` decision 41; `telar-guild#1` story 50; ADR 0006, ADR 0015.
- **Production-ready gate**: `telar-proto#29` decision 22; ADR 0011. A project marked `productionReady: true` must declare a production check (endpoint, log query, or agent judgment) on its deployable repos.
- **Seating and account pools**: `telar-proto#29` decision 7, 77; ADR 0005. Seating maps roles to model and effort; accounts are pools with caps and secret references by name only (never raw secrets).
- **Configuration in tests**: `telar-proto#29` decision 72; `telar-guild#1` Testing Decisions. One schema serves real configs, test configs composed from presets, and presets themselves; guild exports a scenario pack any team config CI can run.

## 2. Data Shapes (`modules/config`)

All schemas use Effect 4 subpath imports (`effect/Schema`) and make invalid states unrepresentable (branded IDs, non-empty tuples, discriminated unions, explicit `NotApplicable`).

### Branded Identifiers and Honest `n/a` Measures

```ts
import * as Schema from "effect/Schema";

export const AreaId = Schema.NonEmptyString.pipe(Schema.brand("AreaId"));
export type AreaId = typeof AreaId.Type;

export const ProjectId = Schema.NonEmptyString.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const RepoId = Schema.NonEmptyString.pipe(Schema.brand("RepoId"));
export type RepoId = typeof RepoId.Type;

export const KindId = Schema.NonEmptyString.pipe(Schema.brand("KindId"));
export type KindId = typeof KindId.Type;

export const ProviderId = Schema.NonEmptyString.pipe(Schema.brand("ProviderId"));
export type ProviderId = typeof ProviderId.Type;

export const AccountId = Schema.NonEmptyString.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;

export const SecretRef = Schema.NonEmptyString.pipe(Schema.brand("SecretRef"));
export type SecretRef = typeof SecretRef.Type;

export const MeasureId = Schema.NonEmptyString.pipe(Schema.brand("MeasureId"));
export type MeasureId = typeof MeasureId.Type;

export const MeasureReadingSchema = Schema.Union([
  Schema.TaggedStruct("Value", {
    amount: Schema.Finite,
    unit: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("NotApplicable", {
    reason: Schema.NonEmptyString,
  }),
]);
export type MeasureReading = typeof MeasureReadingSchema.Type;
```

`MeasureReading` makes it impossible to encode an absent measure as `0`: any repo that does not produce a measure (for example, a docs repo with no build duration) records `{ _tag: "NotApplicable", reason: "no build step" }`.

### Scoped Settings and Specificity Resolution

```ts
export const EffortSchema = Schema.Literals(["low", "medium", "high"]);
export type Effort = typeof EffortSchema.Type;

export const ScopedSettingsSchema = Schema.Struct({
  maxReopenRounds: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
  maxOpenProposals: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
  maxExchangesPerConversation: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
  allowNoRegressionOverride: Schema.optionalKey(Schema.Boolean),
  spendCapUsd: Schema.optionalKey(Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)))),
  requireDesignReview: Schema.optionalKey(Schema.Boolean),
});
export type ScopedSettings = typeof ScopedSettingsSchema.Type;

export const ResolvedSettingsSchema = Schema.Struct({
  maxReopenRounds: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  maxOpenProposals: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  maxExchangesPerConversation: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  allowNoRegressionOverride: Schema.Boolean,
  spendCapUsd: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0))),
  requireDesignReview: Schema.Boolean,
});
export type ResolvedSettings = typeof ResolvedSettingsSchema.Type;

export const SettingOriginSchema = Schema.Literals(["repo", "project", "area", "default"]);
export type SettingOrigin = typeof SettingOriginSchema.Type;

export interface ResolvedField<T> {
  readonly value: T;
  readonly origin: SettingOrigin;
}

export type ResolvedSettingsWithOrigin = {
  readonly [K in keyof ResolvedSettings]: ResolvedField<ResolvedSettings[K]>;
};
```

### First-Class Repos, Production Checks, and Composable Kinds

```ts
export const ProductionCheckSchema = Schema.Union([
  Schema.TaggedStruct("Endpoint", {
    url: Schema.NonEmptyString,
    expectStatus: Schema.Int,
    versionField: Schema.optionalKey(Schema.NonEmptyString),
  }),
  Schema.TaggedStruct("LogQuery", {
    source: Schema.NonEmptyString,
    query: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("AgentJudgment", {
    instructions: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("NotProductionReady", {
    reason: Schema.NonEmptyString,
  }),
]);
export type ProductionCheck = typeof ProductionCheckSchema.Type;

export const RecipeCommandSchema = Schema.Union([
  Schema.TaggedStruct("Command", { command: Schema.NonEmptyString }),
  Schema.TaggedStruct("NotApplicable", { reason: Schema.NonEmptyString }),
]);
export type RecipeCommand = typeof RecipeCommandSchema.Type;

export const RepoRecipesSchema = Schema.Struct({
  check: RecipeCommandSchema,
  build: RecipeCommandSchema,
  lint: RecipeCommandSchema,
  typecheck: RecipeCommandSchema,
  test: RecipeCommandSchema,
});

export const RepoConfigSchema = Schema.Struct({
  id: RepoId,
  remote: Schema.NonEmptyString,
  defaultBranch: Schema.NonEmptyString,
  idealPath: Schema.NonEmptyString,
  recipes: RepoRecipesSchema,
  productionCheck: ProductionCheckSchema,
  measures: Schema.Array(MeasureId),
  overrides: Schema.optionalKey(ScopedSettingsSchema),
});
export type RepoConfig = typeof RepoConfigSchema.Type;

export const ProjectConfigSchema = Schema.Struct({
  id: ProjectId,
  area: AreaId,
  kinds: Schema.Array(KindId),
  repos: Schema.NonEmptyArray(RepoConfigSchema),
  doneWhen: Schema.NonEmptyString,
  protocols: Schema.NonEmptyArray(Schema.NonEmptyString),
  productionReady: Schema.Boolean,
  overrides: Schema.optionalKey(ScopedSettingsSchema),
});
export type ProjectConfig = typeof ProjectConfigSchema.Type;

export type ProjectKindPreset = (base: ProjectDraft) => ProjectDraft;
```

### Areas, Seating, Account Pools, and Root `GuildConfig`

```ts
export const GuildRoleIdSchema = Schema.Literals([
  "user",
  "chief-of-staff",
  "lead",
  "builder",
  "verifier",
  "reviewer",
  "architect",
  "maintainer",
]);
export type GuildRoleId = typeof GuildRoleIdSchema.Type;

export const SeatAssignmentSchema = Schema.Struct({
  provider: ProviderId,
  model: Schema.NonEmptyString,
  effort: EffortSchema,
  fallback: Schema.optionalKey(
    Schema.Struct({
      provider: ProviderId,
      model: Schema.NonEmptyString,
      effort: EffortSchema,
    }),
  ),
});

export const AccountPoolEntrySchema = Schema.Struct({
  id: AccountId,
  provider: ProviderId,
  secretRef: SecretRef,
  cap: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1))),
  allowedAreas: Schema.optionalKey(Schema.NonEmptyArray(AreaId)),
});

export const AreaConfigSchema = Schema.Struct({
  id: AreaId,
  title: Schema.NonEmptyString,
  idealPath: Schema.optionalKey(Schema.NonEmptyString),
  overrides: Schema.optionalKey(ScopedSettingsSchema),
});

export const GuildConfigSchema = Schema.Struct({
  format: Schema.Literal("telar.guild-config/1"),
  defaults: ResolvedSettingsSchema,
  seating: Schema.Record(GuildRoleIdSchema, SeatAssignmentSchema),
  accounts: Schema.NonEmptyArray(AccountPoolEntrySchema),
  areas: Schema.NonEmptyArray(AreaConfigSchema),
  projects: Schema.NonEmptyArray(ProjectConfigSchema),
});
export type GuildConfig = typeof GuildConfigSchema.Type;

export const ConfigValidationErrorSchema = Schema.Struct({
  path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
  code: Schema.NonEmptyString,
  message: Schema.NonEmptyString,
  fix: Schema.NonEmptyString,
});
export type ConfigValidationError = typeof ConfigValidationErrorSchema.Type;
```

## 3. Module Map (`modules/config`)

```text
telar-guild/modules/config/
├── index.ts                 # Public surface: schemas, composeKinds, presets, resolveSettings, validateConfig, testConfig, configScenarioPack
├── lib/
│   ├── schema.ts            # Branded IDs, MeasureReading, RepoConfig, ProjectConfig, AreaConfig, Seating, GuildConfig
│   ├── kinds.ts             # Composable ProjectKindPreset functions + built-in presets (service, library, cli, docs, monorepo)
│   ├── resolve.ts           # Pure specificity resolver: repo -> project -> area -> defaults (with origin tracking)
│   ├── validate.ts          # Field-by-field validator (Effect Schema decode + semantic cross-checks)
│   └── fixtures.ts          # testConfig() factory + configScenarioPack() for team config CI
└── tests/
    ├── resolve.test.ts      # Standalone pure table test for specificity resolution (explicitly authorized by ADR 0007)
    ├── kinds.test.ts        # Composable preset chaining and override semantics
    ├── validate.test.ts     # Field-by-field validation errors and fix hints
    └── scenarios.test.ts    # Config assertion scenarios in telar.scenario/1 form
```

`modules/config` sits at the bottom of `telar-guild`'s dependency DAG: it imports only `effect/Schema` and `effect/Result` (zero imports from `messages`, `protocols`, or `scenarios`).

## 4. Contracts Between `telar-guild` and `telar`

1. **Roster compilation (`modules/config` -> `telar.spec/1` `roster`)**: `seating`, `accounts` (names, caps, constraints — never secret values), and resolved project limits compile into the `roster` section of `telar.spec/1`, so changing a model or cap changes `rosterHash` without changing `casesHash` (`telar-proto#6`).
2. **Scenario config assertions (`telar.scenario/1`)**: Scenarios pass a `GuildConfig` in top-level `config` and assert configuration acceptance or exact `ConfigValidationError` paths under `expect.extensions["guild.configErrors"]` (or via namespaced `guild.config-check` input). Pure `telar-core` runners treat `config` as opaque and report `guild.config-check` as `UNSUPPORTED`; `telar-guild`'s runner validates it against `validateConfig`.
3. **Team CI reuse (Decision 72)**: Any `telar-guild-config` repository imports `validateConfig` and `configScenarioPack` from `telar-guild/modules/config/index.ts` and runs them in its CI with zero live credentials.

## 5. Test Seam and T4's First Scenarios

1. **Story 48 (`config/multi-repo-project`)**: a project with two repos (one API service with `Endpoint` production check, one shared library with `NotProductionReady`) passes `validateConfig`, and each repo resolves its own recipes and production check.
2. **Story 49 (`config/composable-kinds`)**: composing `[libraryKind, cliKind]` with project-level overrides produces a valid `ProjectConfig` where later kinds override earlier defaults and project overrides win last.
3. **Story 50 (`config/measure-na-never-zero`)**: a `docs` repo declares `build: NotApplicable` and produces `MeasureReading.NotApplicable`; validator rejects any schema misuse trying to pass `0` for an undeclared measure.
4. **Story 51 (`config/area-grouping`)**: projects in two areas inherit area-level overrides cleanly; referencing an undeclared `AreaId` fails `validateConfig` at path `["projects", 0, "area"]` with a fix naming declared areas.
5. **Semantic validation errors (`config/invalid-multi-error`)**: a config with three simultaneous errors (unknown area, `productionReady: true` with only `NotProductionReady` repos, cap `1.5`) returns all three field-by-field `ConfigValidationError` entries in one pass.
6. **Standalone specificity table (`modules/config/tests/resolve.test.ts`)**: exhaustive 16-row truth table over `(repo, project, area, default)` presence verifying both winning value and `SettingOrigin` (authorized standalone test per ADR 0007).

## 6. What T4 Removes or Keeps Out

- No filesystem config loader or XDG path discovery yet (pure in-memory schema + validator; file loading joins when the CLI/daemon lands).
- No live secret manager / OS keychain lookup (only branded `SecretRef` names).
- No live provider quota checks or account leasing (belongs to the `machine` installation slice, `telar-proto#14`).
- No per-team custom queries, judgments, or panels in config yet (optional extension slots left open cleanly for Milestones B–C).

## 7. Open Questions

1. **Q1 (Strictness of `productionReady: true` on multi-repo projects):** When a project has two repos (one deployed service, one internal library) and `productionReady: true`, must _every_ repo have a live `ProductionCheck`, or at least one deployable repo?
   - **Recommendation:** Require at least one repo in a `productionReady: true` project to have a non-`NotProductionReady` check, and allow library/helper repos in the same project to declare `NotProductionReady { reason }`.
2. **Q2 (List merging when composing `ProjectKindPreset`s):** When two kinds both set `protocols` or `measures`, should composition replace or union-deduplicate lists?
   - **Recommendation:** Union-deduplicate `protocols` and `measures` across composed kinds (with explicit project-level overrides replacing the list when specified) so composing `serviceKind` + `monorepoKind` accumulates capabilities cleanly without silently dropping protocols.
