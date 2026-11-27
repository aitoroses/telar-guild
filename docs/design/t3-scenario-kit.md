# T3 Design: Scenario Authoring Kit

## 1. Goal and Binding Decisions

Give authors a strictly typed TypeScript kit to author installations and behavioral scenarios in code and compile them to canonical `telar.spec/1` and `telar.scenario/1` JSON data that any `telar` engine runs. Ship a field-by-field `telar check scenario` validator and a CI check proving every user story in the spec has at least one scenario.

Binding decisions implemented:

- **Scenarios authored in code, run as data (`telar.scenario/1`)**: `telar-proto#16` resolution, `telar-proto#29` decisions 71, 75, 81. Authoring uses templates, a typed builder, and `fast-check` generators; all compile to `telar.scenario/1` JSON.
- **Core words only in core inputs; installation inputs namespaced**: `telar-proto#16` resolution, `telar/GLOSSARY.md`. Core inputs are `open`, `world-event`, `message`, `answer`, `clock`, `cancel`, `adopt`; guild-specific inputs use `<namespace>.<name>`.
- **Spec compiled to data (`telar.spec/1`)**: `telar-proto#6`, `telar-proto#18`. Closed `TypeSchema` AST with explicit brands, two-part content hashes (`cases`, `roster`), no numeric protocol versions, no `retired` list.
- **Every user story linked and checked**: `telar-proto#16` resolution, `telar-guild#1` Testing Decisions. Each scenario lists the story IDs it proves; CI fails when an expected story has no scenario.
- **Strict TypeScript + Effect 4 subpath imports + module seams**: `telar-guild/AGENTS.md`, `telar-guild/.oxlintrc.json`, `telar-guild/lint/module-seams.mjs`.

## 2. Data Shapes

All schemas use Effect 4 subpath imports (`effect/Schema`), named exports only, and `Schema.optionalKey` for `exactOptionalPropertyTypes: true`.

### Closed `TypeSchema` and `telar.spec/1` (`modules/protocols`)

```ts
import * as Schema from "effect/Schema";

export const SchemaName = Schema.NonEmptyString.pipe(Schema.brand("SchemaName"));
export type SchemaName = typeof SchemaName.Type;

export const ProtocolName = Schema.NonEmptyString.pipe(Schema.brand("ProtocolName"));
export type ProtocolName = typeof ProtocolName.Type;

export const StateName = Schema.NonEmptyString.pipe(Schema.brand("StateName"));
export type StateName = typeof StateName.Type;

export const RoleName = Schema.NonEmptyString.pipe(Schema.brand("RoleName"));
export type RoleName = typeof RoleName.Type;

export const ClassName = Schema.NonEmptyString.pipe(Schema.brand("ClassName"));
export type ClassName = typeof ClassName.Type;

export const CheckId = Schema.NonEmptyString.pipe(Schema.brand("CheckId"));
export type CheckId = typeof CheckId.Type;

export const ActionId = Schema.NonEmptyString.pipe(Schema.brand("ActionId"));
export type ActionId = typeof ActionId.Type;

export const CasesHash = Schema.NonEmptyString.pipe(Schema.brand("CasesHash"));
export type CasesHash = typeof CasesHash.Type;

export const RosterHash = Schema.NonEmptyString.pipe(Schema.brand("RosterHash"));
export type RosterHash = typeof RosterHash.Type;

export type TypeSchema =
  | { readonly kind: "string" | "number" | "boolean"; readonly brand?: string }
  | { readonly kind: "literal"; readonly value: string | number | boolean }
  | { readonly kind: "enum"; readonly values: readonly [string, ...string[]] }
  | { readonly kind: "array"; readonly item: TypeSchema }
  | {
      readonly kind: "struct";
      readonly fields: Readonly<
        Record<string, { readonly schema: TypeSchema; readonly optional?: true }>
      >;
    };

export const ViewPolicySchema = Schema.Literals(["lineage", "blind", "all"]);
export type ViewPolicy = typeof ViewPolicySchema.Type;

export const CompiledVersionSchema = Schema.Struct({
  spec: Schema.NonEmptyString,
  cases: CasesHash,
  roster: RosterHash,
});
export type CompiledVersion = typeof CompiledVersionSchema.Type;
```

### `telar.scenario/1` Schema and Builder Types (`modules/scenarios`)

```ts
import * as Schema from "effect/Schema";

export const ScenarioId = Schema.NonEmptyString.pipe(Schema.brand("ScenarioId"));
export type ScenarioId = typeof ScenarioId.Type;

export const StoryId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^story-(?:[1-9]|[1-5][0-9]|6[0-4])$/)),
  Schema.brand("StoryId"),
);
export type StoryId = typeof StoryId.Type;

export const CaseAlias = Schema.NonEmptyString.pipe(Schema.brand("CaseAlias"));
export type CaseAlias = typeof CaseAlias.Type;

export const SeatAlias = Schema.NonEmptyString.pipe(Schema.brand("SeatAlias"));
export type SeatAlias = typeof SeatAlias.Type;

export const NamespacedKind = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/)),
  Schema.brand("NamespacedKind"),
);
export type NamespacedKind = typeof NamespacedKind.Type;

export const ScenarioFieldErrorSchema = Schema.Struct({
  path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
  code: Schema.NonEmptyString,
  message: Schema.NonEmptyString,
  fix: Schema.NonEmptyString,
});
export type ScenarioFieldError = typeof ScenarioFieldErrorSchema.Type;

export interface TypedCaseRef<P extends string> {
  readonly kind: "case-ref";
  readonly alias: CaseAlias;
  readonly protocol: P;
}

export interface ScenarioBuilder<Bound extends Record<string, string>> {
  world(world: WorldConfig): ScenarioBuilder<Bound>;
  config(config: string | Readonly<Record<string, unknown>>): ScenarioBuilder<Bound>;
  open<Alias extends string, P extends string>(
    alias: Alias,
    input: {
      readonly protocol: P;
      readonly data?: Readonly<Record<string, unknown>>;
      readonly parent?: keyof Bound & string;
    },
    expect?: StepExpect,
  ): ScenarioBuilder<Bound & Record<Alias, P>>;
  step(step: ScenarioStep): ScenarioBuilder<Bound>;
  build(): ScenarioV1;
}
```

### Story Coverage Manifest (`modules/scenarios`)

```ts
export const StoryEntrySchema = Schema.Struct({
  id: StoryId,
  group: Schema.Literals([
    "working-with-the-system",
    "delivering-software",
    "health-and-garden",
    "judgment-and-automation",
    "messages",
    "seating-accounts-and-projects",
    "data-desk-and-maintainer",
  ]),
  title: Schema.NonEmptyString,
  milestone: Schema.Literals(["A", "B", "C", "D"]),
});
export type StoryEntry = typeof StoryEntrySchema.Type;

export interface StoryCoverageReport {
  readonly total: number;
  readonly covered: ReadonlyMap<StoryId, readonly ScenarioId[]>;
  readonly missing: readonly StoryEntry[];
}
```

## 3. Module Map

```text
telar-guild/
├── modules/
│   ├── protocols/
│   │   ├── index.ts                 # Public surface: spec builders, compileSpec, hashSpec, TelarSpecV1
│   │   ├── lib/
│   │   │   ├── types.ts             # Branded IDs, TypeSchema AST, Effect Schema -> TypeSchema helper
│   │   │   ├── builder.ts           # Typed protocol/role/class/check/action/installation builders
│   │   │   └── compile.ts           # Canonical JSON compiler + two-part SHA-256 hashing (cases, roster)
│   │   └── tests/
│   │       └── compile.test.ts      # Round-trip compile, determinism, brand preservation
│   └── scenarios/
│       ├── index.ts                 # Public surface: ScenarioV1 schema, scenario(), templates, generators, checkScenario, checkStoryCoverage
│       ├── lib/
│       │   ├── schema.ts            # Effect 4 Schema matching telar's telar.scenario.v1.schema.json
│       │   ├── builder.ts           # Fluent typed ScenarioBuilder tracking bound case/seat aliases
│       │   ├── templates.ts         # Reusable pattern templates (checkGateHappyPath, refusalPreservesState, reopenBound, ...)
│       │   ├── generators.ts        # fast-check arbitraries producing seeded ScenarioV1 variants
│       │   ├── check.ts             # Field-by-field validator (Schema decode + alias/protocol/state/role cross-refs)
│       │   └── stories.ts           # 64-story manifest from telar-guild#1 + checkStoryCoverage
│       └── tests/
│           ├── builder.test.ts      # Emitted JSON validates against telar.scenario.v1.schema.json
│           ├── check.test.ts        # Field-by-field errors with fix hints on malformed scenarios
│           └── generators.test.ts   # fast-check property tests for schema validity and alias safety
├── scripts/
│   ├── check-scenario.ts            # CLI entrypoint (`telar check scenario <paths...>`)
│   └── check-stories.ts             # CI gate checking story coverage against compiled scenarios
└── scenarios/                       # Emitted or registered scenario modules compiled to JSON for telar-scenario
```

Dependencies point strictly one way: `modules/scenarios` imports `modules/protocols/index.ts` and `modules/config/index.ts`. `modules/protocols` never imports `modules/scenarios`.

## 4. Contracts Between `telar-guild` and `telar`

1. **Spec Compilation (`modules/protocols` -> `telar-core::protocol`)**:
   - `compileSpec(installation)` emits canonical JSON (`format: "telar.spec/1"`) matching `telar`'s `StoredInstallationSpec`.
   - Every Effect 4 Schema used for case data, messages, checks, and actions carries its `TypeSchema` descriptor (including `brand`), so `telar` enforces nominal brands on data without needing Effect in Rust.
   - `hashSpec(spec)` computes canonical sorted-key SHA-256 hashes for `cases` (everything except `roster`) and `roster` separately (`16`-char lowercase hex), identical to `telar-core::protocol`.
2. **Scenario Emission (`modules/scenarios` -> `telar-scenario`)**:
   - Every builder, template, and `fast-check` generator produces a `ScenarioV1` object that validates against both `ScenarioV1Schema` (Effect 4) and `telar`'s published `telar.scenario.v1.schema.json`.
   - `telar check scenario <path>` validates a JSON scenario file field-by-field: schema shape, `$alias` bound before use, protocol/state/role/check names present in the referenced `telar.spec/1`, and non-empty `stories` when `--require-stories` is set.
   - Exit codes: `0` when all scenarios pass validation; `1` with `path: message (fix: ...)` lines on failure.

## 5. Test Seam and T3's First Scenarios

1. **Schema parity fixture**: emit the T2 check-gated scenario through `modules/scenarios`'s `scenario()` builder and assert byte-for-byte canonical equivalence with `telar`'s `examples/t2-gated-check.scenario.json`, then run it through `telar-scenario` when the Rust binary is present.
2. **Template tests**: `checkGateHappyPath`, `refusalPreservesState`, and `reopenBound` each emit valid `telar.scenario/1` JSON passing `checkScenario`.
3. **Property-based generator tests (`fast-check`)**: 50 seeded generated check-gated scenarios all pass `checkScenario` with zero unbound aliases, zero unknown states, and valid `replay: true`.
4. **Field-by-field checker tests**: malformed scenario (unknown state, unbound `$c9`, non-namespaced unknown input kind, invalid `StoryId`) returns every error at once, each with exact `path`, `code`, `message`, and actionable `fix`.
5. **Story coverage test**: `checkStoryCoverage` passes when all active-milestone stories have linked scenarios and fails naming the exact missing `StoryId` when one is removed.

## 6. What T3 Removes or Keeps Out

- No TypeScript execution engine (scenarios run in `telar`'s Rust `telar-scenario` runner; guild does not reimplement the engine in TS).
- No query, panel, or desk expectations implemented yet (reserved under `expect.extensions["guild.*"]` for later milestones).
- No live world adapters or LLM calls.
- Adds only one dev dependency: `fast-check` (no runtime dependencies beyond `effect`).

## 7. Open Questions

1. **Q1 (Story coverage scope during Milestone A):** `telar-guild#1` defines 64 user stories, while Milestone A covers Stories 1–7 (T5) and 48–51 (T4). Decision 75 step 4 also mentions writing all 64 stories as scenarios before the full engine exists.
   - **Recommendation:** Ship `stories.ts` with all 64 stories tagged by milestone (`A`..`D`). In CI, `checkStoryCoverage({ upToMilestone: "A" })` fails hard for any uncovered Milestone A story (1–7, 48–51) and prints total coverage `N / 64` for visibility; flip the gate to `all` when all 64 story scenarios are authored.
2. **Q2 (Where `telar check scenario` is invoked from before the Rust `telar` CLI ships):** T3 builds the TS validator before `telar`'s unified CLI exists.
   - **Recommendation:** Expose `just check-scenarios` in `telar-guild/justfile` running `node scripts/check-scenario.ts` (and wire it into `just check`). Once `telar`'s CLI binary ships, `telar check scenario` delegates to the same schema and rules.
