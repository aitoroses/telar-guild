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

export const IdentifierString = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/)),
);

export const AreaId = IdentifierString.pipe(Schema.brand("AreaId"));
export type AreaId = typeof AreaId.Type;

export const ProjectId = IdentifierString.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;

export const RepoId = IdentifierString.pipe(Schema.brand("RepoId"));
export type RepoId = typeof RepoId.Type;

export const KindId = IdentifierString.pipe(Schema.brand("KindId"));
export type KindId = typeof KindId.Type;

export const ProviderId = IdentifierString.pipe(Schema.brand("ProviderId"));
export type ProviderId = typeof ProviderId.Type;

export const AccountId = IdentifierString.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;

export const SecretRef = Schema.NonEmptyString.pipe(Schema.brand("SecretRef"));
export type SecretRef = typeof SecretRef.Type;

export const MeasureId = IdentifierString.pipe(Schema.brand("MeasureId"));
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
  repo: AdmittedRepo,
  measureId: MeasureId,
  rawAmount: number | null,
  unit: string,
): Result.Result<MeasureReading, MeasureEvaluationError>;
```

`evaluateMeasure` accepts only an `AdmittedRepo` projected from `AdmittedGuildConfig` (never a raw structural `RepoConfig` object): undeclared measure or `NotApplicable` producer maps `null -> NotApplicable` and **rejects `0`** (`UndeclaredMeasureForRepo` / `ProducerNotApplicableForRepo`); declared measure with active `Command` producer accepts `0 -> Value { amount: 0, unit }` and rejects `null` or unit mismatch.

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

// Module-private resolved schemas (not publicly exported as decode constructors; produced solely by admitGuildConfig):
const RepoConfigSchema = Schema.Struct({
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

// Opaque admitted handles backed by ES private fields (exported type-only from modules/config/index.ts;
// public `.data` can be read/copied, while private `#evidence` cannot be forged, constructed externally,
// or copied by object spread such as `{ ...admittedRepo, ... }`):
export class AdmittedRepo {
  readonly #evidence: "Repo";
  readonly #data: Readonly<typeof RepoConfigSchema.Type>;
  constructor(data: Readonly<typeof RepoConfigSchema.Type>) {
    this.#evidence = "Repo";
    this.#data = data;
  }
  get data(): Readonly<typeof RepoConfigSchema.Type> {
    return this.#data;
  }
}

export class AdmittedProject {
  readonly #evidence: "Project";
  readonly #data: Readonly<ProjectConfigData>;
  readonly #repos: readonly [AdmittedRepo, ...AdmittedRepo[]];
  constructor(
    data: Readonly<ProjectConfigData>,
    repos: readonly [AdmittedRepo, ...AdmittedRepo[]],
  ) {
    this.#evidence = "Project";
    this.#data = data;
    this.#repos = repos;
  }
  get data(): Readonly<ProjectConfigData> {
    return this.#data;
  }
  get repos(): readonly [AdmittedRepo, ...AdmittedRepo[]] {
    return this.#repos;
  }
}

export class AdmittedGuildConfig {
  readonly #evidence: "GuildConfig";
  readonly #data: Readonly<GuildConfigData>;
  readonly #projects: readonly AdmittedProject[];
  constructor(data: Readonly<GuildConfigData>, projects: readonly AdmittedProject[]) {
    this.#evidence = "GuildConfig";
    this.#data = data;
    this.#projects = projects;
  }
  get data(): Readonly<GuildConfigData> {
    return this.#data;
  }
  get projects(): readonly AdmittedProject[] {
    return this.#projects;
  }
}

// Single public admission path used by team CI, configScenarioPack, and guild-config-plugin.ts:
export declare function admitGuildConfig(
  raw: unknown,
): Result.Result<AdmittedGuildConfig, readonly ConfigValidationError[]>;

// Proven projections from an AdmittedGuildConfig:
export declare function getAdmittedProject(
  config: AdmittedGuildConfig,
  projectId: ProjectId,
): AdmittedProject | undefined;

export declare function getAdmittedRepo(
  config: AdmittedGuildConfig,
  projectId: ProjectId,
  repoId: RepoId,
): AdmittedRepo | undefined;

export declare function resolveSettings(
  config: AdmittedGuildConfig,
  target: { readonly areaId: AreaId; readonly projectId?: ProjectId; readonly repoId?: RepoId },
): ResolvedSettingsWithOrigins;
```

### How `admitGuildConfig(raw)` Composes Drafts and Validates in One Pass (F19)

1. **Stage 1 (independent section decode + single composition pass per project)**:
   - Independently decode `format`, `defaults`, `seating`, each `accounts[i]`, and each `areas[i]`, collecting Stage 1 schema errors with exact `path` (e.g., `["accounts", 0, "cap"]`) without aborting later sections.
   - For each `projects[i]`, decode `ProjectDraft` and run `composeProjectDraft(draft)` **once**:
     - Applies each named preset in `draft.kinds` in declaration order (rejecting unknown `KindId` at `["projects", i, "kinds", k]`):
       - **`protocols`**: union-deduplicated across presets; if `draft.protocols` is provided, it **replaces** the composed list.
       - **Preset repo defaults (`recipes`, `ci`, `productionCheck`, `measures`)**: later presets override scalar defaults (`recipes`, `productionCheck`), while list defaults (`ci.requiredChecks` when both are `Checks`, and `measures` by `id`) **union-deduplicate** across presets.
     - **Projection onto each `repo` in `draft.repos`**: every resolved repo inherits the composed preset defaults for `recipes`, `ci`, `productionCheck`, and `measures`; any explicit field on `repo` (`repo.ci`, `repo.measures`, `repo.recipes`, `repo.productionCheck`) **replaces** the preset default on that repo. If neither any preset nor the repo supplies `measures`, the resolved repo defaults `measures` to `[]`.
     - Validates the resulting resolved project (e.g., if `kinds: []` left `protocols` or a repo's `ci`/`recipes`/`productionCheck` missing, reports exact field errors).
2. **Stage 2 (semantic cross-checks across all decoded/composed fragments)**:
   - Every decoded `project.area` exists in decoded `areas`.
   - Every decoded `account.allowedAreas[*]` exists in decoded `areas`.
   - Every `seating[*].provider` has at least one decoded account with that provider.
   - Every composed `project` with `productionReady: true` has at least one resolved `repo` whose `productionCheck._tag !== "NotProductionReady"` (L18).
   - Unique `RepoId` per project and unique `MeasureId` per repo.
3. Returns `Result.succeed(admittedGuildConfig)` (wrapped in the opaque private-field `AdmittedGuildConfig` handle) iff Stage 1 + Stage 2 emit zero errors; otherwise `Result.fail(allErrors)`.

## 3. Module Map

```text
telar-guild/
├── modules/
│   ├── config/                      # Leaf module: imports ONLY effect/Schema and effect/Result
│   │   ├── index.ts                 # Public surface: draft schemas, admitGuildConfig, getAdmittedProject, getAdmittedRepo, composeProjectDraft, presets, resolveSettings, evaluateMeasure, testConfig
│   │   ├── lib/
│   │   │   ├── schema.ts            # Branded IDs, MeasureDecl, MeasureReading, RepoCiConfig, RepoDraft, ProjectDraft, private resolved schemas, opaque private-field AdmittedGuildConfig/AdmittedProject/AdmittedRepo handles (re-exported type-only from index.ts)
│   │   │   ├── kinds.ts             # Built-in presets (service, library, cli, docs, monorepo) + composeProjectDraft (union-dedupe + projection onto repos + explicit replace)
│   │   │   ├── resolve.ts           # Specificity resolver: repo -> project -> area -> defaults (taking AdmittedGuildConfig, returning branded SettingWithOrigin)
│   │   │   ├── measure.ts           # Pure evaluateMeasure(repo: AdmittedRepo, measureId, rawAmount, unit)
│   │   │   ├── admit.ts             # Single public admitGuildConfig(raw) -> Result<AdmittedGuildConfig, ...>: two-stage partial-admission + draft composition + semantic cross-checks
│   │   │   └── fixtures.ts          # testConfig() factory (routed through admitGuildConfig)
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
   - Optional `measureCheck: { projectId, repoId, measureId, rawAmount, unit }`: looks up `getAdmittedRepo(admitted, projectId, repoId)` and runs `evaluateMeasure` against that `AdmittedRepo` -> populates `guild.measure-result`.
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

- **N3 (narrowed type claims & `measures: []` fallback):** `MeasureReading` prevents a variant from carrying both a value and an `n/a` reason, while repo applicability is enforced by `evaluateMeasure(repo: AdmittedRepo, ...)`. Similarly, `SettingWithOrigin<T>` is stamped by `resolveSettings` (a raw structural `{ value, origin }` object does not prove provenance by itself). In draft composition (§2), if neither any preset nor the repo supplies `measures`, the resolved repo explicitly defaults `measures` to `[]`.
- Exact built-in preset definitions (`service`, `library`, `cli`, `docs`, `monorepo`) and their default recipes/ci/measures are settled inside T4 with unit tests in `kinds.test.ts`.
- Exact error code strings for Stage 1 schema errors (mapped from Effect 4's `Schema.Issue` tree) are settled inside T4 with `admit.test.ts`.

## 8. Boundaries

Every external configuration object, measure reading, and stdio plugin frame crosses one schema-driven decode path.

| Boundary                                               | Outside data                                                                                                                   | Single source of truth                                                                                                                                                                                                                                                                                                                   | Single decode path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Conformance test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Raw team configuration (`admitGuildConfig(raw)`)**   | Untyped JSON/object from a team's `telar-guild-config`, `configScenarioPack`, or `guild-config-plugin.ts`                      | Effect 4 Schemas in `modules/config/lib/schema.ts` (`GuildConfigInputSchema` + module-private resolved schemas), which define both TypeScript types and Stage 1 structural validation (zero parallel hand-written decoders)                                                                                                              | `admitGuildConfig(raw: unknown)` (ADR 0050): rejects non-object roots and excess unknown keys at every struct level, decodes each top-level section independently through its Effect 4 Schema (collecting all Stage 1 `Schema.Issue` errors with path, code, reason, and fix), runs `composeProjectDraft` once per decoded `ProjectDraft` (defaulting omitted `measures` to `[]`) and validates the resolved project, then runs Stage 2 semantic cross-checks (`project.area`, `account.allowedAreas`, seating provider coverage, `productionReady` live-check gate, unique IDs). Returns opaque `AdmittedGuildConfig` only on zero errors.                                         | `admit.test.ts` routing every `ProductionCheck` (×4), `RepoCiConfig` (×2), `RecipeCommand` (×2), `ScopedSettings` (×6), `ProjectDraft` (0/1/2+ kinds + explicit overrides), excess-key rejections at each nesting level, out-of-range numbers, and simultaneous Stage 1 + Stage 2 multi-error inputs through `admitGuildConfig`.                                                                                                                                                                        |
| **Measure evaluation (`evaluateMeasure`)**             | Raw numeric reading or `null`, plus `unit` string, for an `AdmittedRepo` projected from `AdmittedGuildConfig`                  | `AdmittedRepo.data.measures` + `AdmittedRepo.data.recipes` + `MeasureReadingSchema` / `MeasureEvaluationErrorSchema`                                                                                                                                                                                                                     | `evaluateMeasure(repo: AdmittedRepo, measureId, rawAmount, unit)` rejects non-finite numbers (`NaN`/`±Infinity`), derives applicability solely from `repo.data.measures` and `repo.data.recipes[decl.producer]`, rejects `0` (and any number) when undeclared or producer is `NotApplicable`, and accepts `0` when declared with an active `Command` producer and matching unit.                                                                                                                                                                                                                                                                                                    | `measure.test.ts` (all repos admitted via `admitGuildConfig`) covering all 4 `MeasureEvaluationError` codes, `null -> NotApplicable`, `0` rejected on absent/not-applicable measures, `0` accepted on declared active measures, non-finite number rejection, unit mismatch, plus `@ts-expect-error` proofs rejecting BOTH a fresh unbranded object AND spread-and-replace copies (`{ ...admittedRepo, data: { ...admittedRepo.data, measures: [m, m] } }` and `{ ...admittedRepo, measures: [m, m] }`). |
| **Stdio v1 plugin (`scripts/guild-config-plugin.ts`)** | `stdin` NDJSON `call` frames from `telar` (`point: "input:guild.config-check"`) and `stdout` `declare`/`answer`/`error` frames | Single published `telar/docs/design/telar.stdio.v1.schema.json` (wire envelope, pinned via `telar-pin.json`, zero independent `StdioCallFrameSchema`) + shared `telar/docs/design/examples/t4a-stdio-frames.json` + Guild-owned `GuildConfigCheckInputSchema` (Effect 4 `Schema.Struct` with excess-property rejection for `args.input`) | Reads one UTF-8 line at a time, parses JSON once, validates the envelope directly against the pinned `telar.stdio.v1.schema.json`, reads already-validated `call` fields (`id`, `point`, `args`, `wrap?`), applies explicit T4 hook-subset domain checks (refuses `wrap === true` with `UNSUPPORTED_WRAP` and any `point !== "input:guild.config-check"` with `UNKNOWN_POINT`), decodes `args.input` via `GuildConfigCheckInputSchema` (zero `as` casts), invokes solely `admitGuildConfig`, `getAdmittedProject`/`getAdmittedRepo`, `resolveSettings`, and `evaluateMeasure`, and writes an envelope-valid `answer` (only `guild.*` keys) or `error` carrying the exact `call.id`. | `plugin.test.ts` validating both inbound and outbound frames against `telar.stdio.v1.schema.json` and `t4a-stdio-frames.json` over stdio pipes (`declare`, `call` with `wrap: true` -> `error`, unknown point -> `error`, malformed `args.input` -> `error` with matching `id`, valid call -> `answer`) plus `config-scenarios.test.ts` running all 6 `scenarios/config/` files through pinned T4a `telar scenario run --plugin guild` with plugin-free replay.                                         |

## 9. Invariants as Types

Types separate raw drafts from admitted configurations and make `n/a`-as-zero and unvalidated config access unrepresentable:

| Type                                                                              | Owner            | Invariants enforced at construction                                                                                                                                                                                                                                                                           | Unrepresentable failure class                                                                                                                                                 |
| --------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AreaId`, `ProjectId`, `RepoId`, `KindId`, `ProviderId`, `AccountId`, `MeasureId` | `modules/config` | Pattern-refined `^[a-z][a-z0-9-]*$` + `Schema.brand` (matching `telar` identifiers so `area`/`project` project directly into `bound.byField` and `scope`)                                                                                                                                                     | Whitespace, uppercase, or mismatched scope/field keys between config and `telar.spec/1`                                                                                       |
| `SecretRef`                                                                       | `modules/config` | Non-empty trimmed `Schema.brand("SecretRef")`                                                                                                                                                                                                                                                                 | Empty secret references                                                                                                                                                       |
| `PositiveInt`, `PositiveFinite`, `AccountCap`                                     | `modules/config` | `PositiveInt`: integer `>= 1` (`maxReopenRounds`, `maxOpenProposals`, `maxExchangesPerConversation`); `PositiveFinite`: finite `> 0` (`spendCapUsd`); `AccountCap`: finite in `(0, 1]` matching `telar.spec/1` `roster.caps`                                                                                  | Zero/fractional bounds, negative spend caps, or account caps `> 1` (such as `1.5`) passing Stage 1                                                                            |
| `RepoDraft` & `ProjectDraft` vs `AdmittedRepo` & `AdmittedProject`                | `modules/config` | Drafts allow optional `recipes`, `ci`, `productionCheck`, `measures`, `protocols`; admitted projections are opaque ES private-field handles (exported type-only from `modules/config/index.ts`) exposing copyable read-only `.data` (and `.repos`) while keeping `#evidence` non-spreadable and unforgeable   | Passing an uncomposed draft, fresh structural object, or spread-and-replace copy (`{ ...admittedRepo, ... }`) to `resolveSettings`, `evaluateMeasure`, or `guildInstallation` |
| `AdmittedGuildConfig`                                                             | `modules/config` | Opaque ES private-field handle exported type-only from `modules/config/index.ts`, constructible solely inside `admitGuildConfig` (resolved schemas stay module-private; even `testConfig()` passes through `admitGuildConfig`); public `.data` and `.projects` can be read/copied without copying `#evidence` | Bypassing ADR 0050's single admission path or using spread-and-replace to smuggle duplicate-measure/unvalidated config into downstream modules                                |
| `MeasureReading`                                                                  | `modules/config` | Tagged union `Value { amount: Finite, unit } \| NotApplicable { reason }` (prevents carrying both a value and an `n/a` reason or omitting the reason; applicability for a given repo is enforced by `evaluateMeasure(repo: AdmittedRepo, ...)`)                                                               | Encoding an absent measure as `0` alongside an `n/a` reason, or omitting the `n/a` reason                                                                                     |
| `ProductionCheck` & `LiveProductionCheck`                                         | `modules/config` | Closed 4-variant union (`Endpoint \| LogQuery \| AgentJudgment \| NotProductionReady`); `LiveProductionCheck` excludes `NotProductionReady`; `admitGuildConfig` enforces at least one `LiveProductionCheck` repo whenever `project.productionReady === true`                                                  | Production-ready project with only `NotProductionReady` repos                                                                                                                 |
| `SettingWithOrigin<T>`                                                            | `modules/config` | Opaque symbol-branded `{ readonly value: T, readonly origin: "repo" \| "project" \| "area" \| "default" }` constructed solely by `resolveSettings(config: AdmittedGuildConfig, ...)` in one resolver walk                                                                                                     | Value and reported origin computed by two diverging paths or forged structurally                                                                                              |

## 10. Size Plan

Estimated total: **~2,700 changed lines** across **4 dependency-ordered PRs**, each at most 1,000 changed lines and independently compiling and green on `just check`:

| PR    | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Est. changed lines | Independent proof (`just check`)                                                                                                                                    |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | `modules/config` draft/input Effect 4 schemas (`schema.ts`: pattern-branded IDs, `AccountCap`, `MeasureDecl`, `MeasureReading`, `ProductionCheck`, `RepoCiConfig`, `RepoDraft`, `ProjectDraft`, module-private resolved schemas, opaque ES private-field `AdmittedGuildConfig`/`AdmittedProject`/`AdmittedRepo` handles exported type-only from `index.ts`), built-in presets (`service`, `library`, `cli`, `docs`, `monorepo`) + `composeProjectDraft` (`kinds.ts`), and `kinds.test.ts`    | ~650               | Preset composition, union-dedupe, repo projection (`measures: []` fallback), and explicit replacement tests green                                                   |
| **2** | `modules/config` single public `admitGuildConfig(raw) -> Result<AdmittedGuildConfig, ...>` (`admit.ts`: two-stage partial admission, excess-key rejection, actionable fixes, `getAdmittedProject`/`getAdmittedRepo`), `testConfig()` routed through `admitGuildConfig` (`fixtures.ts`), and `admit.test.ts`                                                                                                                                                                                  | ~650               | Full Stage 1 + Stage 2 partial-admission, excess-key, unique-ID, `productionReady`, and multi-error tests green                                                     |
| **3** | `modules/config` `resolveSettings(config: AdmittedGuildConfig, ...)` (`resolve.ts` returning branded `SettingWithOrigin<T>`), `evaluateMeasure(repo: AdmittedRepo, ...)` (`measure.ts`), exhaustive 16-row `resolve.test.ts`, and `measure.test.ts` (all configs admitted via `admitGuildConfig`, plus `@ts-expect-error` proofs rejecting BOTH fresh unbranded objects AND spread-and-replace copies of `AdmittedRepo`/`AdmittedGuildConfig`)                                               | ~550               | Exhaustive 16-row specificity table, all `evaluateMeasure` cases, and compile-time admitted-handle (fresh-object + spread-and-replace) guard proofs green           |
| **4** | Advance `telar-pin.json` and CI provisioning to the merged `telar` T4a binary (with `--plugin`, `telar.stdio.v1.schema.json`, and `t4a-stdio-frames.json`); `scripts/guild-config-plugin.ts` (envelope validated directly against pinned `telar.stdio.v1.schema.json` + Guild-owned `GuildConfigCheckInputSchema`); `modules/scenarios/lib/config-pack.ts`; all 6 `scenarios/config/` files (Stories 48–51, multi-error, team-config pack); `plugin.test.ts`; and `config-scenarios.test.ts` | ~850               | Bidirectional stdio conformance against `t4a-stdio-frames.json` and all 6 scenarios green in pinned T4a `telar scenario run --plugin guild` with plugin-free replay |
