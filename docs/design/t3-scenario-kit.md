# T3 Design: Scenario Authoring Kit

## 1. Goal and Binding Decisions

Give authors a strictly typed TypeScript kit to author installations and behavioral scenarios in code and compile them to RFC 8785 canonical `telar.spec/1` (profile `m1`) and `telar.scenario/1` JSON data consumed by the pinned Rust `telar` binary (`telar check scenario` and `telar scenario run`). Ship the 64-story coverage inventory and milestone-gated CI check.

Binding decisions implemented:

- **Scenarios authored in code, run as data (`telar.scenario/1`)**: `telar-proto#16`, `telar-proto#29` decisions 71, 75, 81. Mandatory replay (no `replay` toggle, F14).
- **One `telar` binary, zero duplicate wire checker (build log L16, F6)**: `telar-guild` invokes the pinned `telar` binary and fails hard if it is missing or mismatches `telar-pin.json`. CI partitions runs cleanly by required plugin (`scenarios/core/` without plugins vs `scenarios/config/` with `--plugin guild`) and counts only passing runs.
- **Exact RFC 8785 (JCS) `telar.spec/1` profile `m1` contract (F3, F9, F20)**: `compileSpec` emits JSON matching `telar/docs/design/telar.spec.v1.schema.json` (no `pattern` constraint on strings; generic `validator` ID on structs; per-scope `bound.byField`; `protocol.roleViews`) and verifies exact canonical bytes and 64-hex SHA-256 hashes against `telar/docs/design/examples/t2-spec-vectors.json`.
- **Guild story inventory owned by guild (build log L17, F6)**: `telar` validates generic `telar.scenario/1` syntax only; `telar-guild`'s `scripts/check-stories.ts` validates `StoryId` membership (`story-1`..`story-64`), prints `N/64`, and enforces `--require-milestone A` once Milestone A is reached (T5).
- **Strict TypeScript + Effect 4 subpath imports + module seams**: `telar-guild/AGENTS.md`, `.oxlintrc.json`, `lint/module-seams.mjs`.

## 2. Data Shapes

All schemas use Effect 4 subpath imports (`effect/Schema`), named exports only, and `Schema.optionalKey` for `exactOptionalPropertyTypes: true`.

### Closed `TypeSchema` and `telar.spec/1` Authoring Types (`modules/protocols`)

Matches `telar/docs/design/telar.spec.v1.schema.json` (profile `m1`) one-to-one:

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
  | { readonly kind: "string"; readonly brand?: string; readonly nonEmpty?: boolean }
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
      readonly validator?: string;
    }
  | {
      readonly kind: "union";
      readonly tag: string;
      readonly variants: Readonly<Record<string, TypeSchema>>;
    }
  | { readonly kind: "ref"; readonly schema: SchemaName };

export const CompiledVersionSchema = Schema.Struct({
  specHash: Sha256Hex,
  casesHash: Sha256Hex,
  rosterHash: Sha256Hex,
});
export type CompiledVersion = typeof CompiledVersionSchema.Type;
```

### `telar.scenario/1` Authoring Builder Types (`modules/scenarios`)

TypeScript types serve authoring ergonomics only; wire validation runs once at the Rust `telar check scenario` boundary:

```ts
export const ScenarioId = Schema.NonEmptyString.pipe(Schema.brand("ScenarioId"));
export type ScenarioId = typeof ScenarioId.Type;

export const StoryId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^story-(?:[1-9]|[1-5][0-9]|6[0-4])$/)),
  Schema.brand("StoryId"),
);
export type StoryId = typeof StoryId.Type;

export type BindSeatInput<Cases extends Record<string, string>, R extends string> =
  | { readonly binding: "case"; readonly role: R; readonly case: keyof Cases & string }
  | { readonly binding: "scope"; readonly role: R; readonly scope: string }
  | { readonly binding: "all"; readonly role: R };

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
      readonly forRole?: string;
      readonly scope?: string;
    },
    expect?: StepExpect,
  ): ScenarioBuilder<Cases & Record<Alias, P>, Seats>;
  bindSeat<Alias extends string, R extends string>(
    alias: Alias,
    input: BindSeatInput<Cases, R>,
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
```

## 3. Module Map

```text
telar-guild/
├── modules/
│   ├── protocols/
│   │   ├── index.ts                 # Public surface: spec builders, compileSpec, canonicalJcs, hashSpec, TelarSpecV1
│   │   ├── lib/
│   │   │   ├── types.ts             # Branded IDs, TypeSchema AST (profile m1)
│   │   │   ├── builder.ts           # Typed protocol/role/class/check/action/message/installation builders
│   │   │   └── compile.ts           # RFC 8785 (JCS) canonical JSON emitter + 64-hex SHA-256 hashing (cases, roster, spec)
│   │   └── tests/
│   │       └── compile.test.ts      # Exact byte & hash parity against telar's t2-spec-vectors.json
│   └── scenarios/
│       ├── index.ts                 # Public surface: scenario(), templates, generators, configScenarioPack, checkStoryCoverage, invokeTelar
│       ├── lib/
│       │   ├── types.ts             # Authoring TS types mirroring telar.scenario.v1.schema.json (no replay flag)
│       │   ├── builder.ts           # Fluent ScenarioBuilder tracking bound case & seat aliases (case/scope/all)
│       │   ├── templates.ts         # Reusable pattern templates (checkGateHappyPath, refusalPreservesState, boundedLoop)
│       │   ├── generators.ts        # fast-check arbitraries producing seeded ScenarioV1 variants
│       │   ├── telar-bin.ts         # Pinned `telar` binary resolver & invoker (fails hard if absent/mismatched)
│       │   ├── config-pack.ts       # Team-config scenario pack (populated in T4; lives here so config stays leaf)
│       │   └── stories.ts           # 64-story manifest from telar-guild#1 + guild-side StoryId validation & coverage
│       └── tests/
│           ├── builder.test.ts      # Emitted JSON passes pinned `telar check scenario` and `telar scenario run`
│           ├── parity.test.ts       # Accepted/rejected wire fixtures via pinned `telar`; invalid StoryId via checkStoryCoverage
│           └── generators.test.ts   # fast-check property tests checked & executed by pinned `telar`
├── scenarios/
│   ├── core/                        # Zero-plugin scenarios (T3 parity + T5 Stories 1-7)
│   └── config/                      # Config-plugin scenarios (T4 Stories 48-51 + multi-error + team pack)
├── scripts/
│   ├── run-scenarios.ts             # Partitioned CI runner invoking pinned `telar` for core/ and (once T4 lands) config/
│   └── check-stories.ts             # Validates StoryId inventory, counts ONLY passing runs, prints N/64
└── telar-pin.json                   # Pinned telar version metadata
```

## 4. Contracts Between `telar-guild` and `telar`

1. **RFC 8785 (JCS) Spec Compilation (F3, F9)**:
   - `canonicalJcs` sorts object keys by UTF-16 code units, normalizes `-0` to `0`, rejects non-finite numbers, and uses ECMAScript `JSON.stringify` for numbers and UTF-8 strings — verified byte-for-byte against `telar/docs/design/examples/t2-spec-vectors.json` (`jcsByteVectors` and all 7 `hashVectors`).
   - Only live operational bindings (`seating`, `caps`, `spendCapUsd`, `grants`) emit into `roster`; all protocol definitions, schemas, and `bound` / `bound.byField` tables emit into `cases`.
2. **Partitioned Pinned `telar` Execution (F6)**:
   - `telar-guild` has **no** duplicate TypeScript `checkScenario` validator. `telar-bin.ts` fails hard if the pinned `telar` binary is absent.
   - `scripts/run-scenarios.ts` partitions runs explicitly by plugin requirement so `scenarios/core/` runs strictly without plugins and `scenarios/config/` runs strictly with `--plugin guild --exec node --arg scripts/guild-config-plugin.ts`:
     - `telar check scenario scenarios/core` and `telar scenario run scenarios/core` (exit `0`, zero `--allow-unsupported`).
     - `telar check scenario scenarios/config` and `telar scenario run --plugin guild --exec node --arg scripts/guild-config-plugin.ts -- scenarios/config` (exit `0`, zero `--allow-unsupported`).
   - `scripts/check-stories.ts` consumes the passing run manifest (never counting skipped, failed, or unsupported scenarios), validates every `stories[*]` entry against `stories.ts` (`story-1`..`story-64`), prints `Story coverage: N/64`, and enforces `--require-milestone A` when Milestone A completes (T5 merge).

## 5. Test Seam and T3's First Scenarios

1. **RFC 8785 & SHA-256 vector parity (F3, F9, F20)**: `compile.test.ts` loads `telar/docs/design/examples/t2-spec-vectors.json` and asserts exact canonical bytes for all `jcsByteVectors` and exact 64-hex hashes for all `hashVectors`.
2. **End-to-end T2 parity (F6)**: `builder.test.ts` emits the check-gated release scenario into a temp dir, runs pinned `telar check scenario` and `telar scenario run` (default strict exit), and asserts exit `0`.
3. **Accepted/rejected wire & story-inventory parity (F6)**: `parity.test.ts` runs malformed wire fixtures (unknown state, unbound `$c9`, wrong-typed `open` data, non-namespaced unknown input kind) through pinned `telar check scenario` / `telar scenario run` asserting non-zero exit + field paths, and asserts `checkStoryCoverage` rejects an unknown `StoryId` (`"story-999"`).
4. **Property-based generator tests (`fast-check`)**: 50 seeded generated check-gated scenarios pass pinned `telar check scenario` and `telar scenario run`.
5. **Missing binary refusal test (F6)**: `invokeTelar` against a nonexistent binary path returns a hard error.
6. **Story coverage unit test (L17, F6)**: `checkStoryCoverage({ upToMilestone: "A" })` passes when Stories 1–7 and 48–51 have passing runs and fails naming any missing `StoryId` or any non-passing scenario.

## 6. What T3 Keeps Out

- No duplicate TS wire validator or TS execution engine.
- No optional/skippable Rust runner fallback in CI.
- No query, panel, or desk expectations yet.
- Adds only one dev dependency: `fast-check`.

## 7. Builder Notes

- **BN1:** Skip an absent or empty `scenarios/config/` partition intentionally until T4 introduces it. Still fail if any registered scenario is missing or any non-empty partition has a failing run. Prove the pre-T4 `just check` path with the pinned binary.
- Exact lookup order for `telar-pin.json` (e.g., `TELAR_BIN` env override validated against `telar --version`, falling back to sibling workspace target binary) is settled inside T3 with a failing wrong-version/missing-binary test.
- Exact JSON report format shared between `run-scenarios.ts` and `check-stories.ts` (recording scenario ID, partition, stories, and exit status) is internal to `scripts/`.
