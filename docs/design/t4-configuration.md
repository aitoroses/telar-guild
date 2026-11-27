# T4 Design: Configuration (`telar-guild-config`)

## 1. Goal and Binding Decisions

Define the typed configuration schema for a team's `telar-guild-config`, composable project kinds as reusable presets, first-class repositories with programmable recipes, per-repo CI declarations, and production checks, specificity resolution (`repo -> project -> area -> guild`), a field-by-field validator, derived honest `n/a` measure evaluation (never `0` for an absent measure), test configuration factories, and a Rust-executed stdio v1 scenario runner contract covering User Stories 48–51.

Binding decisions implemented:

- **Three layers (agnostic package vs team config vs trail)**: `telar-proto#29` decisions 2, 4; ADR 0002. Zero personal, company, account, or machine identifiers in `telar-guild`.
- **Projects, areas, and composable kinds**: `telar-proto#29` decisions 8, 41, 42; `telar-guild#1` stories 48, 49, 51; ADR 0006; build log L19. Composed project kinds union-deduplicate list settings (`protocols`, `measures`, `ci.requiredChecks`); an explicit project-level list replaces. The words `card` and `lane` are retired.
- **First-class repos, CI declarations, and specificity resolution**: `telar-proto#29` decisions 40, 44; `telar-guild#1` story 48; ADR 0007; F10. A project owns `1..N` repos, each carrying its own recipes, CI declaration, `idealPath`, and production check; settings resolve strictly `repo -> project -> area -> guild default`.
- **Derived measure `n/a`, never zero**: `telar-proto#29` decision 41; `telar-guild#1` story 50; ADR 0006, ADR 0015; F11. Applicability derives from the repo's declared measures and active recipe producers, rejecting `0` for absent measures while keeping `0` legal for declared ones.
- **Production-ready gate**: `telar-proto#29` decision 22; ADR 0011; build log L18. A `productionReady: true` project requires at least one repo with a live production check (`Endpoint`, `LogQuery`, or `AgentJudgment`); helper/library repos in the same project declare `NotProductionReady { reason }`.
- **Cases vs roster separation (F9)**: Protocol/graph/bound settings (`maxReopenRounds`, `maxExchangesPerConversation`, `maxOpenProposals`, `requireDesignReview`, `allowNoRegressionOverride`, `protocols`) compile into the `cases` artifact (`casesHash`). Only live operational bindings (`seating`, `accounts`/caps, `spendCapUsd`, `grants`) compile into `roster` (`rosterHash`).
- **Configuration in tests via stdio v1 plugin (Decision 72, F5)**: `telar scenario run --plugin guild="node scripts/guild-config-plugin.ts"` drives T4's raw valid and invalid config scenarios in Rust using the real `validateConfig`, `resolveSettings`, and `evaluateMeasure` implementation — superseding the compile-only proposal at build log L23.

## 2. Data Shapes (`modules/config`)

All schemas use Effect 4 subpath imports (`effect/Schema`) and make invalid states unrepresentable.

### Branded Identifiers and Derived `MeasureReading` (F11)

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

export const MeasureProducerSchema = Schema.Literals([
  "build",
  "lint",
  "typecheck",
  "test",
  "check",
]);
export type MeasureProducer = typeof MeasureProducerSchema.Type;

export const MeasureDeclSchema = Schema.Struct({
  id: MeasureId,
  producer: MeasureProducerSchema,
  unit: Schema.NonEmptyString,
});
export type MeasureDecl = typeof MeasureDeclSchema.Type;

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

export const MeasureEvaluationErrorSchema = Schema.Struct({
  code: Schema.Literals([
    "UndeclaredMeasureForRepo",
    "ProducerNotApplicableForRepo",
    "MissingValueForDeclaredMeasure",
    "UnitMismatchForMeasure",
  ]),
  repoId: RepoId,
  measureId: MeasureId,
  message: Schema.NonEmptyString,
});
export type MeasureEvaluationError = typeof MeasureEvaluationErrorSchema.Type;
```

**Derived applicability rule (`evaluateMeasure`, F11)**:

```ts
export declare function evaluateMeasure(
  repo: RepoConfig,
  measureId: MeasureId,
  rawAmount: number | null,
  unit: string,
): Result.Result<MeasureReading, MeasureEvaluationError>;
```

- If `repo.measures` does **not** declare `measureId`:
  - `rawAmount === null` -> `Result.succeed({ _tag: "NotApplicable", reason: "measure not declared for repo" })`.
  - `rawAmount !== null` (including `0`) -> `Result.fail({ code: "UndeclaredMeasureForRepo", ... })`. A docs repo can **never** report `0 ms` for an undeclared build measure.
- If `repo.measures` declares `measureId`, look up `repo.recipes[decl.producer]`:
  - If the recipe is `NotApplicable { reason }`:
    - `rawAmount === null` -> `Result.succeed({ _tag: "NotApplicable", reason })`.
    - `rawAmount !== null` (including `0`) -> `Result.fail({ code: "ProducerNotApplicableForRepo", ... })`.
  - If the recipe is `Command`:
    - `rawAmount === null` -> `Result.fail({ code: "MissingValueForDeclaredMeasure", ... })`.
    - `unit !== decl.unit` -> `Result.fail({ code: "UnitMismatchForMeasure", ... })`.
    - Otherwise (including `rawAmount === 0`) -> `Result.succeed({ _tag: "Value", amount: rawAmount, unit })`. Zero stays legal for an actual measurement (for example, `0` lint warnings).

### Scoped Settings, Cases-vs-Roster Split, and Specificity Resolution (F9)

Settings split cleanly into **protocol/graph behavior** (compiled into `cases`, pinned to `casesHash`) and **live operational caps** (`spendCapUsd`, compiled into `roster`, pinned to `rosterHash`):

```ts
export const EffortSchema = Schema.Literals(["low", "medium", "high"]);
export type Effort = typeof EffortSchema.Type;

export const ScopedSettingsSchema = Schema.Struct({
  // Compiled into `cases` (changing any of these changes casesHash):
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
  requireDesignReview: Schema.optionalKey(Schema.Boolean),
  // Compiled into `roster` (live operational cap; does NOT alter casesHash):
  spendCapUsd: Schema.optionalKey(Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)))),
});
export type ScopedSettings = typeof ScopedSettingsSchema.Type;

export const ResolvedSettingsSchema = Schema.Struct({
  maxReopenRounds: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  maxOpenProposals: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  maxExchangesPerConversation: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  allowNoRegressionOverride: Schema.Boolean,
  requireDesignReview: Schema.Boolean,
  spendCapUsd: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0))),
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

Default guild settings include `maxExchangesPerConversation: 50` (build log L21) and `maxReopenRounds: 2` (decision 19).

### First-Class Repos with CI Declarations, Production Checks, and Composable Kinds (F10)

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

export const RepoCiConfigSchema = Schema.Union([
  Schema.TaggedStruct("Checks", {
    requiredChecks: Schema.NonEmptyArray(Schema.NonEmptyString),
    workflowRef: Schema.optionalKey(Schema.NonEmptyString),
  }),
  Schema.TaggedStruct("NotApplicable", {
    reason: Schema.NonEmptyString,
  }),
]);
export type RepoCiConfig = typeof RepoCiConfigSchema.Type;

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
  ci: RepoCiConfigSchema,
  productionCheck: ProductionCheckSchema,
  measures: Schema.Array(MeasureDeclSchema),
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

Composition semantics (build log L19, F10):

- Across composed `ProjectKindPreset`s, list fields (`protocols`, `measures` by `id`, and `ci.requiredChecks` when both presets declare `Checks`) are **union-deduplicated** in declaration order.
- An explicit project-level (or repo-level) list override **replaces** the composed list.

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

Semantic cross-checks in `validateConfig(raw: unknown)` (all reported in one pass, never stopping at the first error):

1. Every `project.area` exists in `areas`.
2. Every `account.allowedAreas[*]` exists in `areas`.
3. Every `seating[*].provider` (and `fallback.provider`) has at least one matching entry in `accounts`.
4. Every `project` with `productionReady: true` has at least one `repo` whose `productionCheck._tag !== "NotProductionReady"` (L18).
5. Every `repo` in `project.repos` has a unique `RepoId` and a valid `ci` declaration (`Checks` has non-empty `requiredChecks`; `NotApplicable` has a non-empty `reason`, F10).
6. Every `repo.measures[*].id` is unique within its repo.

## 3. Module Map

```text
telar-guild/
├── modules/
│   ├── config/
│   │   ├── index.ts                 # Public surface: schemas, composeKinds, presets, resolveSettings, validateConfig, evaluateMeasure, testConfig
│   │   ├── lib/
│   │   │   ├── schema.ts            # Branded IDs, MeasureDecl, MeasureReading, RepoCiConfig, RepoConfig, ProjectConfig, GuildConfig
│   │   │   ├── kinds.ts             # Composable ProjectKindPreset functions (union-dedupe lists) + built-in presets (service, library, cli, docs, monorepo)
│   │   │   ├── resolve.ts           # Pure specificity resolver: repo -> project -> area -> defaults (with origin tracking)
│   │   │   ├── measure.ts           # Pure evaluateMeasure(repo, measureId, rawAmount, unit) (derived n/a, rejects 0 when absent)
│   │   │   ├── validate.ts          # Field-by-field validator (Effect Schema decode + all semantic cross-checks in one pass)
│   │   │   └── fixtures.ts          # testConfig() factory (pure config data; zero dependency on modules/scenarios)
│   │   └── tests/
│   │       ├── resolve.test.ts      # Exhaustive 16-row specificity truth table (authorized standalone test per ADR 0007)
│   │       ├── kinds.test.ts        # Composable preset chaining, list union-dedupe, explicit project list replacement
│   │       ├── measure.test.ts      # Derived n/a vs legal 0 for declared measures
│   │       └── validate.test.ts     # Field-by-field validation errors and fix hints
│   └── scenarios/
│       ├── lib/
│       │   └── config-pack.ts       # configScenarioPack(rawTeamConfig) -> ScenarioV1[] (owned at scenario boundary, F5)
│       └── tests/
│           └── config-scenarios.test.ts # Runs Stories 48-51 + invalid-multi-error + team-config pack through pinned `telar scenario run --plugin ...`
└── scripts/
    └── guild-config-plugin.ts       # Thin stdio v1 NDJSON plugin (~50 lines) invoking real validateConfig / resolveSettings / evaluateMeasure
```

Notice the clean dependency boundary (F5): `modules/config` sits at the bottom of `telar-guild`'s DAG and imports ONLY `effect/Schema` and `effect/Result`. `configScenarioPack` lives in `modules/scenarios/lib/config-pack.ts` (exported from `modules/scenarios/index.ts`), breaking the round-1 cycle.

## 4. T4 Runner Contract (Decision & Rationale for F5)

**Decision (superseding proposal L23 "milestone A runs no JS")**: Execute T4's configuration scenarios in Rust using `telar`'s already-decided **stdio v1** plugin protocol (`telar-proto#5`, `#25`):

```bash
telar scenario run --plugin guild="node scripts/guild-config-plugin.ts" <scenario.json>
```

**Why this contract beats compile-time-only (L23)**:

1. L23 cannot test an invalid raw configuration (for example, a config with 3 simultaneous validation errors) because an invalid config cannot compile into a valid `telar.spec/1`. Pre-computing errors into the scenario input would fake the test instead of invoking the real validator.
2. Stdio v1 is already `telar`'s sanctioned external process contract (`telar-proto#5`, `#25`), keeps `telar-js` / QuickJS completely out of Milestone A (A6, K1), keeps `telar-core` pure with zero guild words (A1, A2), and keeps the OS subprocess strictly inside `telar-powers::process::ProcessPower` under an explicit CLI grant (A3).
3. `telar-scenario` persists every plugin response as `Fact::ExtensionObserved` in `trail.sqlite`, so mandatory end-of-run replay verifies all extension assertions from the persisted trail without re-running the plugin.

**Exact wire contract**:

- **Input**: Namespaced input `guild.config-check` carrying:
  - `rawConfig` (inline raw JSON object) OR `useScenarioConfig: true` (reads the scenario's top-level `config` raw JSON object — used by `configScenarioPack(rawTeamConfig)`).
  - Optional `resolveFor`: `{ projectId, repoId }` to compute `resolveSettings`.
  - Optional `measureCheck`: `{ projectId, repoId, measureId, rawAmount, unit }` to run `evaluateMeasure`.
- **Plugin (`scripts/guild-config-plugin.ts`)**: Reads one NDJSON request line (`v: 1`), imports ONLY `modules/config/index.ts`, runs the real `validateConfig`, `resolveSettings`, and `evaluateMeasure`, and writes one NDJSON response line setting lowercase kebab-case extension keys matching `telar.scenario/1`'s regex `^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$`:
  - `guild.config-errors`: `ConfigValidationError[]` (`[]` when valid).
  - `guild.resolved-settings`: resolved settings + origins + per-repo `ci` / `recipes` / `productionCheck` when valid and `resolveFor` is provided.
  - `guild.measure-result`: `{ ok: true, reading: MeasureReading } | { ok: false, error: MeasureEvaluationError }` when `measureCheck` is provided.
- **Loud refusal without plugin**: Running `telar scenario run <t4-scenario.json>` WITHOUT `--plugin guild=...` returns `ScenarioOutcome::Unsupported` and exits non-zero (`2`).
- **Cases vs roster compilation contract (F9)**:
  - `maxReopenRounds`, `maxOpenProposals`, `maxExchangesPerConversation`, `allowNoRegressionOverride`, `requireDesignReview`, and `protocols` compile into `telar.spec/1`'s `cases` part (`casesHash`).
  - `seating`, `accounts` (names and caps — never secret values), `spendCapUsd`, and `grants` compile into `telar.spec/1`'s `roster` part (`rosterHash`).
- **Team CI reuse (Decision 72)**: Any `telar-guild-config` repository imports `configScenarioPack` from `telar-guild/modules/scenarios/index.ts` and runs it through `telar scenario run --plugin guild="node scripts/guild-config-plugin.ts"` with zero live credentials.

## 5. Test Seam and T4's First Scenarios

Every scenario below executes through pinned `telar scenario run --plugin guild="node scripts/guild-config-plugin.ts"` with mandatory SQLite replay (exit code `0`, zero `--allow-unsupported`):

1. **Story 48 (`config/multi-repo-project`)**: raw config with one `productionReady: true` project owning two repos — an API service (`ci: Checks { requiredChecks: ["deploy-smoke"] }`, `productionCheck: Endpoint`) and a shared library (`ci: Checks { requiredChecks: ["library-tests"] }`, `productionCheck: NotProductionReady { reason }`). Asserts `guild.config-errors: []` and exact resolved `recipes`, `ci.requiredChecks`, `idealPath`, and `productionCheck` for BOTH repos.
2. **Story 49 (`config/composable-kinds`)**: composes `[libraryKind, cliKind]` verifying union-deduplicated `protocols`, `measures`, and `ci.requiredChecks`, plus an explicit project-level list override replacing the composed list, passing through `guild.config-check` with `guild.config-errors: []`.
3. **Story 50 (`config/measure-na-never-zero`)**: three distinct `guild.config-check` steps against the same config containing a `docs` repo (`build: NotApplicable`, `measures: []`) and a `service` repo (`lint: Command`, `measures: [{ id: "lint-warnings", producer: "lint", unit: "warnings" }]`):
   - `docs` + `build-duration-ms` + `rawAmount: null` -> `guild.measure-result` is `{ ok: true, reading: { _tag: "NotApplicable", ... } }`.
   - `docs` + `build-duration-ms` + `rawAmount: 0` -> `guild.measure-result` is `{ ok: false, error: { code: "UndeclaredMeasureForRepo" } }`.
   - `service` + `lint-warnings` + `rawAmount: 0` -> `guild.measure-result` is `{ ok: true, reading: { _tag: "Value", amount: 0, unit: "warnings" } }`.
4. **Story 51 (`config/area-grouping`)**: projects in two areas inherit area-level overrides cleanly (`guild.resolved-settings` proves `origin: "area"`), while a raw config referencing an undeclared `AreaId` fails at `guild.config-errors[0].path == ["projects", 0, "area"]` with a fix naming declared areas.
5. **Failing raw-config multi-error proof (`config/invalid-multi-error`, F5)**: passes a raw invalid config with three simultaneous errors (unknown area, `productionReady: true` with only `NotProductionReady` repos, cap `1.5`) directly to `telar scenario run --plugin ...` and asserts `guild.config-errors` contains all three errors freshly computed by `validateConfig`.
6. **Passing team-config pack proof (`config/team-config-pack`, F5)**: passes `testConfig()` into `configScenarioPack(rawTeamConfig)` and runs the generated scenario pack through `telar scenario run --plugin ...`, asserting exit `0`.
7. **Standalone specificity table (`modules/config/tests/resolve.test.ts`)**: exhaustive 16-row truth table over `(repo, project, area, default)` presence verifying winning value and `SettingOrigin` (authorized standalone test per ADR 0007).

## 6. What T4 Removes or Keeps Out

- No filesystem config loader or XDG path discovery yet.
- No live secret manager / OS keychain lookup (only branded `SecretRef` names).
- No live CI adapter or webhook execution (T4 declares and validates `RepoCiConfig`; live CI integration belongs to T6+).
- No live provider quota checks or account leasing (`machine` slice, `telar-proto#14`).
- No QuickJS / `telar-js` execution (A6).

## 7. Resolved Decisions (Formerly Open Questions)

1. **Q1 (`productionReady: true` on multi-repo projects)**: Decided (build log L18) — requires at least one repo with a non-`NotProductionReady` check; helper/library repos declare `NotProductionReady { reason }`.
2. **Q2 (List merging across `ProjectKindPreset`s)**: Decided (build log L19) — union-deduplicate list settings across composed kinds; explicit project-level list replaces.
3. **T4 runner contract (F5, superseding L23 proposal)**: Recommended and specified in §4 — stdio v1 plugin (`scripts/guild-config-plugin.ts`) invoked by `telar scenario run --plugin guild=...` via `telar-powers::process`, logged in `decisions.tsv` for maintainer confirmation.
