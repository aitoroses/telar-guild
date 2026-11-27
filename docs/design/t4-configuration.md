# T4 Design: Configuration (`telar-guild-config`)

## 1. Goal and Binding Decisions

Define the typed configuration schema for a team's `telar-guild-config`, composable project kinds as reusable presets, first-class repositories with recipes, per-repo CI declarations, `idealPath`, and production checks, specificity resolution (`repo -> project -> area -> guild`), one public admission path (`admitGuildConfig`) that composes team project drafts once and validates the resolved config in two partial-admission stages, derived honest `n/a` measure evaluation (never `0` for an absent measure), test config factories, and the `#5` stdio v1 plugin executing Stories 48–51 through `telar`'s T4a stdio hook.

**Depends on `telar` T4a** (`telar/docs/design/t4a-stdio-hook.md`, build log L28).

Binding decisions implemented:

- **Three layers (agnostic package vs team config vs trail)**: `telar-proto#29` decisions 2, 4; ADR 0002. Zero personal, company, account, or machine identifiers in `telar-guild`.
- **One public admission path composing team project drafts (build log L19, F19)**: `admitGuildConfig(raw)` accepts raw team configs where `projects[*]` entries may be project drafts with `kinds` + overrides, composes each draft once (union-deduplicating preset `protocols`, `ci.requiredChecks`, and `measures`, projecting preset `ci`/`measures` onto resolved repo fields, and letting explicit draft/repo lists replace), and validates the resolved config. Team CI and Story 49 run through this single path.
- **First-class repos, CI declarations, and specificity resolution (decisions 40, 44; Story 48; F10, F19)**: Each repo carries recipes, `ci`, `idealPath`, `productionCheck`, and `measures`; settings resolve strictly `repo -> project -> area -> guild default`.
- **Derived measure `n/a`, never zero (decision 41; Story 50; F11)**: `evaluateMeasure` derives applicability from `repo.measures` + active recipe producer, rejecting `0` for absent measures while accepting `0` for declared ones.
- **Production-ready gate (build log L18)**: `productionReady: true` requires at least one repo with a live production check (`Endpoint`, `LogQuery`, `AgentJudgment`); helper/library repos declare `NotProductionReady { reason }`.
- **Cases vs roster separation (F9)**: Behavior/bound settings (`maxReopenRounds`, `maxExchangesPerConversation`, `maxOpenProposals`, `requireDesignReview`, `allowNoRegressionOverride`, `protocols`) project into `cases` (`bound.byField` keyed by `area`/`project`, pinned to `casesHash`). Live operational bindings (`seating`, `accounts`/caps, `spendCapUsd`, `grants`) compile into `roster` (`rosterHash`).
- **T4 stdio v1 runner contract — DECIDED (build log L28, F5)**: `telar scenario run --plugin guild --exec node --arg scripts/guild-config-plugin.ts` using `telar-proto#5` `op/ext/PROTOCOL.md` frames (`declare` with `capabilities: []`, ID-correlated `call` and `answer` or `error`), with persisted `Fact::ExtensionObserved` for plugin-free restart replay.

## 2. Data Shapes (`modules/config`)

All schemas use Effect 4 subpath imports (`effect/Schema`) and make invalid states unrepresentable.

### Branded Identifiers and Derived `MeasureReading` (F11)

```ts
import * as Schema from "effect/Schema";
import type * as Result from "effect/Result";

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
  Schema.TaggedStruct("Value", { amount: Schema.Finite, unit: Schema.NonEmptyString }),
  Schema.TaggedStruct("NotApplicable", { reason: Schema.NonEmptyString }),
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

export declare function evaluateMeasure(
  repo: RepoConfig,
  measureId: MeasureId,
  rawAmount: number | null,
  unit: string,
): Result.Result<MeasureReading, MeasureEvaluationError>;
```

`evaluateMeasure` rules: undeclared measure or `NotApplicable` producer maps `null -> NotApplicable` and **rejects `0`** (`UndeclaredMeasureForRepo` / `ProducerNotApplicableForRepo`); declared measure with active `Command` producer accepts `0 -> Value { amount: 0, unit }` and rejects `null` or unit mismatch.

### Scoped Settings and Cases-vs-Roster Split (F9)

```ts
export const EffortSchema = Schema.Literals(["low", "medium", "high"]);
export type Effort = typeof EffortSchema.Type;

export const ScopedSettingsSchema = Schema.Struct({
  // Compiled into `cases` (projected into bound.byField; changes casesHash):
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
```

Default settings include `maxExchangesPerConversation: 50` (build log L21) and `maxReopenRounds: 2`.

### Repos, CI Declarations, Draft Input, and Single Public Admission (`admitGuildConfig`, F10, F19)

```ts
export const ProductionCheckSchema = Schema.Union([
  Schema.TaggedStruct("Endpoint", {
    url: Schema.NonEmptyString,
    expectStatus: Schema.Int,
    versionField: Schema.optionalKey(Schema.NonEmptyString),
  }),
  Schema.TaggedStruct("LogQuery", { source: Schema.NonEmptyString, query: Schema.NonEmptyString }),
  Schema.TaggedStruct("AgentJudgment", { instructions: Schema.NonEmptyString }),
  Schema.TaggedStruct("NotProductionReady", { reason: Schema.NonEmptyString }),
]);
export type ProductionCheck = typeof ProductionCheckSchema.Type;

export const RepoCiConfigSchema = Schema.Union([
  Schema.TaggedStruct("Checks", {
    requiredChecks: Schema.NonEmptyArray(Schema.NonEmptyString),
    workflowRef: Schema.optionalKey(Schema.NonEmptyString),
  }),
  Schema.TaggedStruct("NotApplicable", { reason: Schema.NonEmptyString }),
]);
export type RepoCiConfig = typeof RepoCiConfigSchema.Type;

export const RecipeCommandSchema = Schema.Union([
  Schema.TaggedStruct("Command", { command: Schema.NonEmptyString }),
  Schema.TaggedStruct("NotApplicable", { reason: Schema.NonEmptyString }),
]);

export const RepoRecipesSchema = Schema.Struct({
  check: RecipeCommandSchema,
  build: RecipeCommandSchema,
  lint: RecipeCommandSchema,
  typecheck: RecipeCommandSchema,
  test: RecipeCommandSchema,
});

// Resolved RepoConfig (after preset projection; every field concrete):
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

// Team-authored RepoDraft (ci, recipes, productionCheck, measures optional — filled by project kinds unless explicitly overridden):
export const RepoDraftSchema = Schema.Struct({
  id: RepoId,
  remote: Schema.NonEmptyString,
  defaultBranch: Schema.NonEmptyString,
  idealPath: Schema.NonEmptyString,
  recipes: Schema.optionalKey(RepoRecipesSchema),
  ci: Schema.optionalKey(RepoCiConfigSchema),
  productionCheck: Schema.optionalKey(ProductionCheckSchema),
  measures: Schema.optionalKey(Schema.Array(MeasureDeclSchema)),
  overrides: Schema.optionalKey(ScopedSettingsSchema),
});
export type RepoDraft = typeof RepoDraftSchema.Type;

// Team-authored ProjectDraft accepted directly inside GuildConfigInput.projects[*]:
export const ProjectDraftSchema = Schema.Struct({
  id: ProjectId,
  area: AreaId,
  kinds: Schema.Array(KindId),
  repos: Schema.NonEmptyArray(RepoDraftSchema),
  doneWhen: Schema.NonEmptyString,
  protocols: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString)),
  productionReady: Schema.Boolean,
  overrides: Schema.optionalKey(ScopedSettingsSchema),
});
export type ProjectDraft = typeof ProjectDraftSchema.Type;

// Resolved ProjectConfig (output of admitGuildConfig):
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

// Single public admission path used by team CI, configScenarioPack, and guild-config-plugin.ts:
export declare function admitGuildConfig(
  raw: unknown,
): Result.Result<GuildConfig, readonly ConfigValidationError[]>;
```

### How `admitGuildConfig(raw)` Composes Drafts and Validates in One Pass (F19)

1. **Stage 1 (independent section decode + single composition pass per project)**:
   - Independently decode `format`, `defaults`, `seating`, each `accounts[i]`, and each `areas[i]`, collecting Stage 1 schema errors with exact `path` (e.g., `["accounts", 0, "cap"]`) without aborting later sections.
   - For each `projects[i]`, decode `ProjectDraft` and run `composeProjectDraft(draft)` **once**:
     - Applies each named preset in `draft.kinds` in declaration order (rejecting unknown `KindId` at `["projects", i, "kinds", k]`):
       - **`protocols`**: union-deduplicated across presets; if `draft.protocols` is provided, it **replaces** the composed list.
       - **Preset repo defaults (`recipes`, `ci`, `productionCheck`, `measures`)**: later presets override scalar defaults (`recipes`, `productionCheck`), while list defaults (`ci.requiredChecks` when both are `Checks`, and `measures` by `id`) **union-deduplicate** across presets.
     - **Projection onto each `repo` in `draft.repos`**: every resolved `RepoConfig` inherits the composed preset defaults for `recipes`, `ci`, `productionCheck`, and `measures`; any explicit field on `repo` (`repo.ci`, `repo.measures`, `repo.recipes`, `repo.productionCheck`) **replaces** the preset default on that repo.
     - Validates the resulting resolved `ProjectConfig` (e.g., if `kinds: []` left `protocols` or a repo's `ci`/`recipes`/`productionCheck` missing, reports exact field errors).
2. **Stage 2 (semantic cross-checks across all decoded/composed fragments)**:
   - Every decoded `project.area` exists in decoded `areas`.
   - Every decoded `account.allowedAreas[*]` exists in decoded `areas`.
   - Every `seating[*].provider` has at least one decoded account with that provider.
   - Every composed `project` with `productionReady: true` has at least one resolved `repo` whose `productionCheck._tag !== "NotProductionReady"` (L18).
   - Unique `RepoId` per project and unique `MeasureId` per repo.
3. Returns `Result.succeed(resolvedGuildConfig)` iff Stage 1 + Stage 2 emit zero errors; otherwise `Result.fail(allErrors)`.

## 3. Module Map

```text
telar-guild/
├── modules/
│   ├── config/                      # Leaf module: imports ONLY effect/Schema and effect/Result
│   │   ├── index.ts                 # Public surface: schemas, admitGuildConfig, composeProjectDraft, presets, resolveSettings, evaluateMeasure, testConfig
│   │   ├── lib/
│   │   │   ├── schema.ts            # Branded IDs, MeasureDecl, MeasureReading, RepoCiConfig, RepoDraft, RepoConfig, ProjectDraft, ProjectConfig, GuildConfig
│   │   │   ├── kinds.ts             # Built-in presets (service, library, cli, docs, monorepo) + composeProjectDraft (union-dedupe + projection onto repos + explicit replace)
│   │   │   ├── resolve.ts           # Specificity resolver: repo -> project -> area -> defaults (with origin tracking)
│   │   │   ├── measure.ts           # Pure evaluateMeasure(repo, measureId, rawAmount, unit)
│   │   │   ├── admit.ts             # Single public admitGuildConfig(raw): two-stage partial-admission + draft composition + semantic cross-checks
│   │   │   └── fixtures.ts          # testConfig() factory (pure config data)
│   │   └── tests/
│   │       ├── resolve.test.ts      # Exhaustive 16-row specificity truth table (ADR 0007)
│   │       ├── kinds.test.ts        # Preset composition, union-dedupe, repo projection, explicit replacement
│   │       ├── measure.test.ts      # Derived n/a vs legal 0
│   │       └── admit.test.ts        # Partial-admission multi-error & draft admission coverage
│   └── scenarios/
│       ├── lib/
│       │   └── config-pack.ts       # configScenarioPack(rawTeamConfig) -> ScenarioV1[] (calls guild.config-check -> admitGuildConfig)
│       └── tests/
│           └── config-scenarios.test.ts # Runs scenarios/config/ through pinned `telar scenario run --plugin guild --exec node --arg scripts/guild-config-plugin.ts`
└── scripts/
    └── guild-config-plugin.ts       # Thin `#5` stdio v1 NDJSON plugin (capabilities: [], fills: ["input:guild.config-check"])
```

## 4. T4 Runner Contract (`#5` Stdio v1 — Decided, Build Log L28, F5, F19)

Invoked via explicit executable + argv (no shell string):

```bash
telar scenario run \
  --plugin guild --exec node --arg scripts/guild-config-plugin.ts \
  -- scenarios/config/
```

`scripts/guild-config-plugin.ts` speaks `telar-proto#5` `op/ext/PROTOCOL.md`:

1. **Startup `declare`**:
   ```json
   {
     "type": "declare",
     "v": 1,
     "name": "guild-config",
     "capabilities": [],
     "opens": [],
     "fills": ["input:guild.config-check"],
     "wraps": []
   }
   ```
2. **Handles `call` for `point: "input:guild.config-check"`** with `args: { stepIndex, input, scenarioConfig }`:
   - Always runs `admitGuildConfig(rawConfig ?? scenarioConfig)` as the **sole** admission path -> populates `guild.config-errors` (`[]` on success).
   - Optional `resolveFor: { projectId, repoId }`: reads the admitted/composed `GuildConfig` -> populates `guild.resolved-project` (`{ id, kinds, protocols }`) and `guild.resolved-repo` (`{ repoId, idealPath, recipes, ci, productionCheck, measures, settings }`).
   - Optional `measureCheck: { projectId, repoId, measureId, rawAmount, unit }`: runs `evaluateMeasure` against the admitted/composed `RepoConfig` -> populates `guild.measure-result`.
3. **Replies `{"type":"answer","id":call.id,"value":{"extensions":{...}}}`** (only `guild.*` lowercase kebab-case keys).
4. **Plugin-free replay**: `telar` (T4a) persists `Fact::ExtensionObserved` with `step_index` and RFC 8785 `input_digest` and replays without spawning `guild-config-plugin.ts`.

## 5. Test Seam and T4's First Scenarios (`scenarios/config/`)

Every scenario runs through pinned `telar scenario run --plugin guild --exec node --arg scripts/guild-config-plugin.ts` with mandatory plugin-free restart replay (exit `0`, zero `--allow-unsupported`):

1. **Story 48 (`config/multi-repo-project`, F10, F19)**: raw config with one `productionReady: true` project owning `api-service` (`ci: ["deploy-smoke"]`, `idealPath: "docs/api-ideal.md"`, `Endpoint`) and `shared-lib` (`ci: ["library-tests"]`, `idealPath: "docs/lib-ideal.md"`, `NotProductionReady`). Executes **two** `guild.config-check` steps (`resolveFor` `api-service`, then `resolveFor` `shared-lib`), asserting `guild.config-errors: []` and exact `idealPath`, `recipes`, `ci.requiredChecks`, and `productionCheck` on BOTH repos.
2. **Story 49 (`config/composable-kinds`, F19)**: passes a real raw team config through `admitGuildConfig` (zero detached probe!) containing TWO draft projects:
   - `projects[0]` (`kinds: ["library", "cli"]`, repo draft omitting `ci`, `measures`, `recipes`, `productionCheck`, project omitting `protocols`): asserts `guild.config-errors: []`, `guild.resolved-project.protocols` is the union-deduped `library ∪ cli` protocols, and `guild.resolved-repo` carries the union-deduped `ci.requiredChecks` and `measures` projected onto the repo!
   - `projects[1]` (`kinds: ["library", "cli"]`, explicit `protocols: ["conversation"]`, explicit `repo.ci: Checks { requiredChecks: ["custom-only"] }`): asserts `guild.resolved-project.protocols == ["conversation"]` and `guild.resolved-repo.ci.requiredChecks == ["custom-only"]` (explicit replacement).
3. **Story 50 (`config/measure-na-never-zero`, F11)**: three `guild.config-check` steps on `docs` (`build: NotApplicable`, `measures: []`) and `service` (`lint: Command`, `measures: ["lint-warnings"]`): `docs + null -> NotApplicable`, `docs + 0 -> UndeclaredMeasureForRepo`, `service + 0 -> Value { amount: 0, unit: "warnings" }`.
4. **Story 51 (`config/area-grouping`)**: asserts `origin: "area"` on `guild.resolved-repo.settings` for two areas, and asserts unknown `AreaId` produces `guild.config-errors[0].path == ["projects", 0, "area"]` with a fix listing declared areas.
5. **Partial-admission multi-error proof (`config/invalid-multi-error`, F5, F19)**: raw config with simultaneous `accounts[0].cap = 1.5` (Stage 1 schema error), unknown `projects[0].area` (Stage 2 semantic error), and `productionReady: true` with only `NotProductionReady` repos (Stage 2 semantic error) -> asserts `guild.config-errors` contains **all three** errors in one pass.
6. **Passing team-config pack proof (`config/team-config-pack`, F5)**: `configScenarioPack(testConfig())` executed through the same pinned Rust + plugin command, asserting exit `0`.
7. **Standalone specificity table (`modules/config/tests/resolve.test.ts`)**: 16-row truth table over `(repo, project, area, default)` (ADR 0007).

## 6. What T4 Keeps Out

- No filesystem config loader, XDG discovery, live secrets, live CI adapter, or live quota checks.
- No QuickJS / `telar-js` execution (A6).

## 7. Builder Notes

- Exact built-in preset definitions (`service`, `library`, `cli`, `docs`, `monorepo`) and their default recipes/ci/measures are settled inside T4 with unit tests in `kinds.test.ts`.
- Exact error code strings for Stage 1 schema errors (mapped from Effect 4's `Schema.Issue` tree) are settled inside T4 with `admit.test.ts`.
