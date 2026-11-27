# T3 Design: Scenario Authoring Kit

## 1. Goal and Binding Decisions

Give authors a strictly typed TypeScript kit to author installations and behavioral scenarios in code and compile them to canonical `telar.spec/1` and `telar.scenario/1` JSON data consumed by the pinned Rust `telar` binary (`telar check scenario` and `telar scenario run`). Ship the 64-story coverage inventory and milestone-gated CI coverage check.

Binding decisions implemented:

- **Scenarios authored in code, run as data (`telar.scenario/1`)**: `telar-proto#16`, `telar-proto#29` decisions 71, 75, 81. Authoring uses templates, a typed builder, and `fast-check` generators; all compile to `telar.scenario/1` JSON with mandatory replay (no `replay: false` opt-out, F14).
- **One `telar` binary, zero duplicate wire checker (build log L16, F6)**: `telar` ships `telar check scenario` and `telar scenario run` over one Rust loader. `telar-guild` invokes the pinned `telar` binary and fails hard if it is absent — it never re-implements the wire validator in TypeScript.
- **Complete versioned `telar.spec/1` wire contract (F3, F9)**: `compileSpec` emits JSON conforming to `telar/docs/design/telar.spec.v1.schema.json` and computes identical 64-hex SHA-256 `casesHash`, `rosterHash`, and `specHash` verified against `telar/docs/design/examples/t2-spec-vectors.json`.
- **Milestone-gated story coverage over all 64 stories (build log L17, F6)**: `stories.ts` lists all 64 stories from `telar-guild#1` tagged by milestone (`A`..`D`). The Milestone A CI gate activates when Milestone A is reached (T5), not at T3 merge before T4–T5 exist, and prints total coverage `N / 64`.
- **Strict TypeScript + Effect 4 subpath imports + module seams**: `telar-guild/AGENTS.md`, `telar-guild/.oxlintrc.json`, `telar-guild/lint/module-seams.mjs`.

## 2. Data Shapes

All schemas use Effect 4 subpath imports (`effect/Schema`), named exports only, and `Schema.optionalKey` for `exactOptionalPropertyTypes: true`.

### Closed `TypeSchema` and `telar.spec/1` Authoring Types (`modules/protocols`)

Matches `telar/docs/design/telar.spec.v1.schema.json` one-to-one (including `union`, `ref`, `std-ref`, `authorizedRoles`, `delegatedWhenAway`, `children.condition`, `allowEmpty`, and `roster` containing only live operational bindings):

```ts
import * as Schema from "effect/Schema";

export const SchemaName = Schema.NonEmptyString.pipe(Schema.brand("SchemaName"));
export type SchemaName = typeof SchemaName.Type;

export const ProtocolName = Schema.NonEmptyString.pipe(Schema.brand("ProtocolName"));
export type ProtocolName = typeof ProtocolName.Type;

export const StateName = Schema.NonEmptyString.pipe(Schema.brand("StateName"));
export type StateName = typeof StateName.Type;

export const StepName = Schema.NonEmptyString.pipe(Schema.brand("StepName"));
export type StepName = typeof StepName.Type;

export const RoleName = Schema.NonEmptyString.pipe(Schema.brand("RoleName"));
export type RoleName = typeof RoleName.Type;

export const ClassName = Schema.NonEmptyString.pipe(Schema.brand("ClassName"));
export type ClassName = typeof ClassName.Type;

export const CheckId = Schema.NonEmptyString.pipe(Schema.brand("CheckId"));
export type CheckId = typeof CheckId.Type;

export const ActionId = Schema.NonEmptyString.pipe(Schema.brand("ActionId"));
export type ActionId = typeof ActionId.Type;

export const Sha256Hex = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  Schema.brand("Sha256Hex"),
);
export type Sha256Hex = typeof Sha256Hex.Type;

export type TypeSchema =
  | {
      readonly kind: "string";
      readonly brand?: string;
      readonly nonEmpty?: boolean;
      readonly pattern?: string;
    }
  | {
      readonly kind: "number";
      readonly brand?: string;
      readonly integer?: boolean;
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly kind: "boolean"; readonly brand?: string }
  | { readonly kind: "literal"; readonly value: string | number | boolean }
  | { readonly kind: "enum"; readonly values: readonly [string, ...string[]] }
  | { readonly kind: "array"; readonly item: TypeSchema; readonly nonEmpty?: boolean }
  | {
      readonly kind: "struct";
      readonly fields: Readonly<
        Record<string, { readonly schema: TypeSchema; readonly optional?: true }>
      >;
    }
  | {
      readonly kind: "union";
      readonly tag: string;
      readonly variants: Readonly<Record<string, TypeSchema>>;
    }
  | { readonly kind: "ref"; readonly schema: SchemaName }
  | { readonly kind: "std-ref"; readonly std: "telar.std/brief/1" | "telar.std/typed-ref/1" };

export const CompiledVersionSchema = Schema.Struct({
  specHash: Sha256Hex,
  casesHash: Sha256Hex,
  rosterHash: Sha256Hex,
});
export type CompiledVersion = typeof CompiledVersionSchema.Type;
```

### `telar.scenario/1` Authoring Builder Types (`modules/scenarios`)

TypeScript types serve **authoring ergonomics** only (autocompletion, compile-time alias tracking, `fast-check` generators). Wire validation runs once at the Rust `telar check scenario` boundary:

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

export interface ScenarioBuilder<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
> {
  world(world: WorldConfig): ScenarioBuilder<Cases, Seats>;
  config(config: string | Readonly<Record<string, unknown>>): ScenarioBuilder<Cases, Seats>;
  open<Alias extends string, P extends string>(
    alias: Alias,
    input: {
      readonly protocol: P;
      readonly data?: Readonly<Record<string, unknown>>;
      readonly parent?: keyof Cases & string;
      readonly scope?: string;
    },
    expect?: StepExpect,
  ): ScenarioBuilder<Cases & Record<Alias, P>, Seats>;
  bindSeat<Alias extends string, R extends string>(
    alias: Alias,
    input: {
      readonly role: R;
      readonly case: keyof Cases & string;
      readonly scope?: string;
    },
    expect?: StepExpect,
  ): ScenarioBuilder<Cases, Seats & Record<Alias, R>>;
  closeSeat(seat: keyof Seats & string, expect?: StepExpect): ScenarioBuilder<Cases, Seats>;
  step(step: ScenarioStep): ScenarioBuilder<Cases, Seats>;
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
  readonly total: number; // 64
  readonly coveredCount: number;
  readonly covered: ReadonlyMap<StoryId, readonly ScenarioId[]>;
  readonly missingForActiveMilestones: readonly StoryEntry[];
}
```

## 3. Module Map

```text
telar-guild/
├── modules/
│   ├── protocols/
│   │   ├── index.ts                 # Public surface: spec builders, compileSpec, canonicalJson, hashSpec, TelarSpecV1
│   │   ├── lib/
│   │   │   ├── types.ts             # Branded IDs, TypeSchema AST, Effect Schema -> TypeSchema descriptor helper
│   │   │   ├── builder.ts           # Typed protocol/role/class/check/action/message/installation builders
│   │   │   └── compile.ts           # Canonical sorted-key JSON emitter + 64-hex SHA-256 hashing (cases, roster, spec)
│   │   └── tests/
│   │       └── compile.test.ts      # Vector parity against telar's t2-spec-vectors.json (hashes + brand retention)
│   └── scenarios/
│       ├── index.ts                 # Public surface: scenario(), templates, generators, configScenarioPack, checkStoryCoverage, invokeTelar
│       ├── lib/
│       │   ├── types.ts             # Authoring TypeScript types mirroring telar.scenario.v1.schema.json (no replay flag)
│       │   ├── builder.ts           # Fluent typed ScenarioBuilder tracking bound case & seat aliases
│       │   ├── templates.ts         # Reusable pattern templates (checkGateHappyPath, refusalPreservesState, boundedLoop, ...)
│       │   ├── generators.ts        # fast-check arbitraries producing seeded ScenarioV1 variants
│       │   ├── telar-bin.ts         # Pinned `telar` binary resolver & invoker (fails hard if binary is missing or wrong version)
│       │   ├── config-pack.ts       # Team-config scenario pack (populated in T4; owned here so config never imports scenarios)
│       │   └── stories.ts           # 64-story manifest from telar-guild#1 + checkStoryCoverage
│       └── tests/
│           ├── builder.test.ts      # Emitted JSON passes pinned `telar check scenario` and `telar scenario run`
│           ├── parity.test.ts       # Accepted and rejected wire fixtures verified through pinned `telar check scenario`
│           └── generators.test.ts   # fast-check property tests checked by pinned `telar check scenario`
├── scripts/
│   ├── run-scenarios.ts             # Compiles scenario modules to JSON and invokes pinned `telar check scenario` & `telar scenario run`
│   └── check-stories.ts             # Prints N/64 coverage; enforces active milestone gate once Milestone A is reached
└── telar-pin.json                   # Pinned telar version / binary resolution metadata (checked by CI; missing binary is a hard error)
```

Dependencies stay strictly one way: `modules/scenarios` imports `modules/protocols/index.ts` and `modules/config/index.ts`. `modules/config` and `modules/protocols` never import `modules/scenarios`.

## 4. Contracts Between `telar-guild` and `telar`

1. **Spec Compilation (`modules/protocols` -> `telar-core::protocol`, F3, F9)**:
   - `compileSpec(installation)` emits canonical JSON matching `telar/docs/design/telar.spec.v1.schema.json`.
   - `canonicalJson` and `hashSpec` implement the exact UTF-8 sorted-key canonical JSON + 64-hex SHA-256 algorithm verified against `telar/docs/design/examples/t2-spec-vectors.json` (`base`, `roster-only-change`, `bounded-loop-max-50`, `bounded-loop-max-10`).
   - Only live operational bindings (`seating`, `caps`, `spendCapUsd`, `grants`) emit into `roster`; all protocol definitions, schemas, and loop bounds emit into `cases`.
2. **Single Rust Boundary (`modules/scenarios` -> pinned `telar` binary, F6)**:
   - `telar-guild` has **no** duplicate TypeScript `checkScenario` validator.
   - `telar-bin.ts` resolves the pinned `telar` binary (`TELAR_BIN` or workspace build pinned by `telar-pin.json`). If the binary is missing, not executable, or mismatches the pinned version, `invokeTelar` **fails hard** — CI can never go green by skipping Rust execution.
   - `just check-scenarios` runs:
     1. `telar check scenario <emitted-dir>` (single wire & cross-reference checker).
     2. `telar scenario run <emitted-dir>` (exits non-zero on `Failed`, `ReplayMismatch`, `Invalid`, or `Unsupported`; `--allow-unsupported` is never used in normal CI).
3. **Milestone Story Coverage Gate (L17, F6)**:
   - `stories.ts` contains all 64 stories from `telar-guild#1` tagged with milestones `A`..`D`.
   - `check-stories.ts` always prints `Story coverage: N/64`.
   - At T3 merge (before T4 and T5 exist), `check-stories.ts` runs in report-only mode for `N/64` plus unit tests proving the gate fails when an active-milestone story is missing.
   - When Milestone A completes (T5 merge), `just check` enables `--require-milestone A`, failing hard unless all Milestone A stories (Stories 1–7 and 48–51) are covered by passing Rust-executed scenarios.

## 5. Test Seam and T3's First Scenarios

1. **Shared canonical spec vector parity (F3, F9)**: `compile.test.ts` loads `telar/docs/design/examples/t2-spec-vectors.json` and asserts exact 64-hex `casesHash`, `rosterHash`, and `specHash` equality across all four vectors, proving `roster`-only edits leave `casesHash` unchanged and bound edits (`50 -> 10`) change `casesHash`.
2. **End-to-end T2 scenario parity (F6)**: `builder.test.ts` builds the check-gated release scenario through `scenario()`, writes it to a temp file, runs pinned `telar check scenario` AND `telar scenario run` (default flags, no `--allow-unsupported`), and asserts exit code `0`.
3. **Accepted and rejected wire parity fixtures (F6)**: `parity.test.ts` runs both valid scenarios and deliberately malformed fixtures (unknown state, unbound `$c9`, wrong-typed `open` data, non-namespaced unknown input kind, invalid `StoryId`) through pinned `telar check scenario` / `telar scenario run`, asserting exact non-zero exit codes and field-path diagnostics.
4. **Property-based generator tests (`fast-check`)**: 50 seeded generated check-gated scenarios all pass pinned `telar check scenario` and `telar scenario run` with zero unbound aliases and mandatory replay.
5. **Missing binary refusal test (F6)**: unit test proving `invokeTelar` with a nonexistent binary path returns a hard error (never silently passes).
6. **Story coverage unit test (F6, L17)**: `checkStoryCoverage({ upToMilestone: "A" })` passes when Stories 1–7 and 48–51 are registered and fails naming the exact missing `StoryId` when any one is dropped.

## 6. What T3 Removes or Keeps Out

- No duplicate TypeScript `checkScenario` wire validator (Rust `telar check scenario` is the sole authority, F6).
- No TypeScript execution engine (scenarios run in `telar`'s Rust runner).
- No optional/skippable Rust runner fallback in CI.
- No query, panel, or desk expectations implemented yet (reserved under `expect.extensions["guild.*"]` for later milestones).
- Adds only one dev dependency: `fast-check` (zero new runtime dependencies beyond `effect`).

## 7. Resolved Decisions (Formerly Open Questions)

1. **Q1 (Story coverage scope during Milestone A)**: Decided (build log L17, F6) — all 64 stories listed in `stories.ts` tagged by milestone; prints `N/64` always; active `--require-milestone A` CI gate turns on when Milestone A is reached (T5), not at T3 merge.
2. **Q2 (Single `telar` CLI)**: Decided (build log L16, F6) — T2 ships one `telar` binary (`telar check scenario`, `telar scenario run`) over one Rust loader; T3 calls that pinned binary and fails hard if missing.
