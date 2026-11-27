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

export const IdentifierString = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/)),
);
export const NamespacedOrIdString = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)?$/)),
);

export const SchemaName = IdentifierString.pipe(Schema.brand("SchemaName"));
export type SchemaName = typeof SchemaName.Type;

export const ProtocolName = IdentifierString.pipe(Schema.brand("ProtocolName"));
export type ProtocolName = typeof ProtocolName.Type;

export const StateName = IdentifierString.pipe(Schema.brand("StateName"));
export type StateName = typeof StateName.Type;

export const StepName = IdentifierString.pipe(Schema.brand("StepName"));
export type StepName = typeof StepName.Type;

export const RoleName = IdentifierString.pipe(Schema.brand("RoleName"));
export type RoleName = typeof RoleName.Type;

export const ClassName = IdentifierString.pipe(Schema.brand("ClassName"));
export type ClassName = typeof ClassName.Type;

export const CheckId = NamespacedOrIdString.pipe(Schema.brand("CheckId"));
export type CheckId = typeof CheckId.Type;

export const ActionId = NamespacedOrIdString.pipe(Schema.brand("ActionId"));
export type ActionId = typeof ActionId.Type;

export const Sha256Hex = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  Schema.brand("Sha256Hex"),
);
export type Sha256Hex = typeof Sha256Hex.Type;

export const ValidatorId = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*\/[a-z][a-z0-9-]*\/[1-9][0-9]*$/),
  ),
  Schema.brand("ValidatorId"),
);
export type ValidatorId = typeof ValidatorId.Type;

export const PositiveInt = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.brand("PositiveInt"),
);
export type PositiveInt = typeof PositiveInt.Type;

export const FiniteNumber = Schema.Finite.pipe(Schema.brand("FiniteNumber"));
export type FiniteNumber = typeof FiniteNumber.Type;

export type TypeSchema =
  | { readonly kind: "string"; readonly brand?: string; readonly nonEmpty?: boolean }
  | {
      readonly kind: "number";
      readonly brand?: string;
      readonly integer?: boolean;
      readonly min?: FiniteNumber;
      readonly max?: FiniteNumber;
    }
  | { readonly kind: "boolean"; readonly brand?: string }
  | { readonly kind: "literal"; readonly value: string | FiniteNumber | boolean }
  | { readonly kind: "enum"; readonly values: readonly [string, ...string[]] }
  | { readonly kind: "array"; readonly item: TypeSchema; readonly nonEmpty?: boolean }
  | {
      readonly kind: "struct";
      readonly fields: Readonly<
        Record<string, { readonly schema: TypeSchema; readonly optional?: true }>
      >;
      readonly validator?: ValidatorId;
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

TypeScript types serve authoring ergonomics and prevent unbound aliases before JSON is emitted; wire validation runs once at the Rust `telar check scenario` boundary:

```ts
export const ScenarioId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[a-z0-9][a-z0-9/_.-]*$/)),
  Schema.brand("ScenarioId"),
);
export type ScenarioId = typeof ScenarioId.Type;

export const StoryId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^story-(?:[1-9]|[1-5][0-9]|6[0-4])$/)),
  Schema.brand("StoryId"),
);
export type StoryId = typeof StoryId.Type;

// Rejects plain widened `string` so alias maps never collapse to Record<string, ...>:
export type LiteralAlias<A extends string> = string extends A ? never : A;

export type CaseBindingDescriptor<Cases extends Record<string, string>> = {
  readonly kind: "case";
  readonly protocol: string;
  readonly parent?: keyof Cases & string;
  readonly forRole?: string;
  readonly scope?: string;
  readonly index?: number;
};

export type SeatBindingDescriptor<Cases extends Record<string, string>> = {
  readonly kind: "seat";
  readonly role: string;
  readonly case?: keyof Cases & string;
  readonly scope?: string;
  readonly index?: number;
};

export type StepBindingDescriptor<Cases extends Record<string, string>> =
  | CaseBindingDescriptor<Cases>
  | SeatBindingDescriptor<Cases>;

export type StepBindMap<Cases extends Record<string, string>> = Readonly<
  Record<string, StepBindingDescriptor<Cases>>
>;

// Rejects widened `Record<string, ...>` bind maps:
export type LiteralBindMap<
  Cases extends Record<string, string>,
  Bind extends StepBindMap<Cases>,
> = string extends keyof Bind ? never : Bind;

// Derives newly bound case aliases strictly from actual `kind: "case"` descriptors:
export type BoundCasesFrom<Bind extends Readonly<Record<string, { readonly kind: string }>>> =
  string extends keyof Bind
    ? {}
    : {
        readonly [
          K in keyof Bind as Bind[K] extends { readonly kind: "case" } ? K & string : never
        ]: Bind[K] extends {
          readonly kind: "case";
          readonly protocol: infer P extends string;
        }
          ? P
          : never;
      };

// Derives newly bound seat aliases strictly from actual `kind: "seat"` descriptors:
export type BoundSeatsFrom<Bind extends Readonly<Record<string, { readonly kind: string }>>> =
  string extends keyof Bind
    ? {}
    : {
        readonly [
          K in keyof Bind as Bind[K] extends { readonly kind: "seat" } ? K & string : never
        ]: Bind[K] extends {
          readonly kind: "seat";
          readonly role: infer R extends string;
        }
          ? R
          : never;
      };

export type BindSeatInput<Cases extends Record<string, string>, R extends string> =
  | { readonly binding: "case"; readonly role: R; readonly case: keyof Cases & string }
  | { readonly binding: "scope"; readonly role: R; readonly scope: string }
  | { readonly binding: "all"; readonly role: R };

export interface StepExpect<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
> {
  readonly result?: ResultExpect;
  readonly states?: Readonly<Partial<Record<keyof Cases & string, string>>>;
  readonly phases?: Readonly<Partial<Record<keyof Cases & string, CasePhase>>>;
  readonly data?: Readonly<
    Partial<Record<keyof Cases & string, Readonly<Record<string, unknown>>>>
  >;
  readonly debts?: Readonly<
    Partial<Record<keyof Cases & string, Readonly<Record<string, DebtExpect>>>>
  >;
  readonly seatDebts?: Readonly<
    Partial<Record<keyof Seats & string, readonly SeatDebtExpect<keyof Cases & string>[]>>
  >;
  readonly views?: Readonly<
    Partial<Record<keyof Seats & string, ViewExpect<keyof Cases & string>>>
  >;
  readonly trail?: TrailExpect;
  readonly world?: WorldExpect;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

export interface ScenarioBuilder<
  Cases extends Record<string, string>,
  Seats extends Record<string, string>,
> {
  world(world: WorldConfig): ScenarioBuilder<Cases, Seats>;
  config(config: string | Readonly<Record<string, unknown>>): ScenarioBuilder<Cases, Seats>;
  open<const Alias extends string, P extends string>(
    alias: LiteralAlias<Alias>,
    input: {
      readonly protocol: P;
      readonly data?: Readonly<Record<string, unknown>>;
      readonly parent?: keyof Cases & string;
      readonly forRole?: string;
      readonly scope?: string;
    },
    expect?: StepExpect<Cases & Record<Alias, P>, Seats>,
  ): ScenarioBuilder<Cases & Record<Alias, P>, Seats>;
  bindSeat<const Alias extends string, R extends string>(
    alias: LiteralAlias<Alias>,
    input: BindSeatInput<Cases, R>,
    expect?: StepExpect<Cases, Seats & Record<Alias, R>>,
  ): ScenarioBuilder<Cases, Seats & Record<Alias, R>>;
  closeSeat(
    seat: keyof Seats & string,
    expect?: StepExpect<Cases, Seats>,
  ): ScenarioBuilder<Cases, Seats>;
  roleAvailability(
    input: { readonly role: string; readonly available: boolean; readonly reason?: string },
    expect?: StepExpect<Cases, Seats>,
  ): ScenarioBuilder<Cases, Seats>;
  answer(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    options?: {
      readonly note?: string;
      readonly expect?: StepExpect<Cases, Seats>;
    },
  ): ScenarioBuilder<Cases, Seats>;
  answer<const Bind extends StepBindMap<Cases>>(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    options: {
      readonly note?: string;
      readonly bind: LiteralBindMap<Cases, Bind>;
      readonly expect?: StepExpect<Cases & BoundCasesFrom<Bind>, Seats & BoundSeatsFrom<Bind>>;
    },
  ): ScenarioBuilder<Cases & BoundCasesFrom<Bind>, Seats & BoundSeatsFrom<Bind>>;
  message(
    input: {
      readonly case: keyof Cases & string;
      readonly seat: keyof Seats & string;
      readonly toRole: string;
      readonly messageKind: string;
      readonly payload: Readonly<Record<string, unknown>>;
    },
    expect?: StepExpect<Cases, Seats>,
  ): ScenarioBuilder<Cases, Seats>;
  cancel(
    input: { readonly case: keyof Cases & string; readonly reason: string },
    expect?: StepExpect<Cases, Seats>,
  ): ScenarioBuilder<Cases, Seats>;
  worldEvent(
    event: WorldEventInput,
    expect?: StepExpect<Cases, Seats>,
  ): ScenarioBuilder<Cases, Seats>;
  clock(input: ClockInput, expect?: StepExpect<Cases, Seats>): ScenarioBuilder<Cases, Seats>;
  extension(
    input: NamespacedInput,
    expect?: StepExpect<Cases, Seats>,
  ): ScenarioBuilder<Cases, Seats>;
  build(): ScenarioV1;
}
```

No untyped public `step(...)` escape hatch exists on `ScenarioBuilder`; negative malformed/unbound-alias wire tests use a test-local `rawScenarioFixture` helper inside `modules/scenarios/tests/` (never exported from `modules/scenarios/index.ts`).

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
   - `canonicalJcs` sorts object keys by UTF-16 code units, normalizes `-0` to `0`, rejects non-finite numbers and lone UTF-16 surrogates (U+D800–U+DFFF, per RFC 8785 §3.2.2.2 — never merely escaping them via `JSON.stringify`), and emits deterministic UTF-8 JSON — verified byte-for-byte against `telar/docs/design/examples/t2-spec-vectors.json` (`jcsByteVectors` and all 7 `hashVectors`).
   - Only live operational bindings (`seating`, `caps`, `spendCapUsd`, `grants`) emit into `roster`; all protocol definitions, schemas, and `bound` / `bound.byField` tables emit into `cases` (T5 extends `modules/protocols` with `exclusiveMin`/`exclusiveMax` and `protocol.bounds` / `step.bound.ref` when the pin advances to T5a).
2. **Partitioned Pinned `telar` Execution (F6)**:
   - `telar-guild` has **no** duplicate TypeScript `checkScenario` validator. `telar-bin.ts` fails hard if the pinned `telar` binary is absent or mismatches `telar --version` (all other `stdout`/`stderr` output is treated strictly as diagnostics).
   - `scripts/run-scenarios.ts` enumerates sorted `*.scenario.json` files per partition and passes explicit file paths to the pinned `telar` binary (T2's CLI takes multiple explicit file paths for both commands; directory arguments land in T4a PR 4), partitioning runs strictly by plugin requirement:
     - Core partition (no plugins): `telar check scenario <sorted scenarios/core/*.scenario.json...>` and `telar scenario run <sorted scenarios/core/*.scenario.json...>` (exit `0`, zero `--allow-unsupported`).
     - Config partition (once T4 lands): `telar check scenario <sorted scenarios/config/*.scenario.json...>` and `telar scenario run --plugin guild --exec node --arg scripts/guild-config-plugin.ts -- <sorted scenarios/config/*.scenario.json...>` (exit `0`, zero `--allow-unsupported`).
   - `scripts/check-stories.ts` consumes the combined passing run manifest (never counting skipped, failed, or unsupported scenarios), validates every `stories[*]` entry against `stories.ts` (`story-1`..`story-64`), prints `Story coverage: N/64`, and enforces `--require-milestone A` when Milestone A completes (T5 merge, consuming both `core/` and `config/` passing runs).

## 5. Test Seam and T3's First Scenarios

1. **RFC 8785 & SHA-256 vector parity (PR 1, binary-free, F3, F9, F20)**: `compile.test.ts` loads `telar/docs/design/examples/t2-spec-vectors.json` and asserts exact canonical bytes for all `jcsByteVectors`, exact 64-hex hashes for all `hashVectors`, and rejection of non-finite numbers and lone UTF-16 surrogates.
2. **End-to-end T2 parity & emitted-wire matrix (PR 2, F6)**: `builder.test.ts` wraps every T2-contract emitted `TypeSchema`, `NeedDecl`, `EffectDecl`, `ActionDecl`, `MessageDecl`, `BoundDecl`, `RoleView`, `openData`/`engineManagedFields`, and `ScenarioBuilder` construct in minimal scenario fixtures verified by pinned `telar check scenario`, runs the check-gated release scenario through `telar scenario run` (exit `0`), and proves via `@ts-expect-error` type tests that unbound aliases, plain `string`-typed alias variables in `open`/`bindSeat`, no-bind `answer(input)` followed by an unbound alias, explicit widened type arguments on `answer` (such as `answer<Record<string, ...>>(input)` omitting `options`), and widened computed-key `bind` maps on `answer` cannot compile through the public `ScenarioBuilder` API.
3. **Accepted/rejected wire & story-inventory parity (PR 2, F6)**: `parity.test.ts` uses a test-local raw fixture helper and splits admission-only assertions (`telar check scenario`: unknown state in step/expect, unbound `$c9`, malformed envelope, non-namespaced unknown input kind -> non-zero exit + field paths) from runtime value-admission assertions (`telar scenario run`: `open` with object `data` of the wrong _installation_ `protocol.data` type -> execution failure / `INVALID_CASE_DATA`), and asserts `checkStoryCoverage` rejects an unknown `StoryId` (`"story-999"`).
4. **Property-based generator tests (`fast-check`, PR 3)**: 50 seeded generated check-gated scenarios pass pinned `telar check scenario` and `telar scenario run`.
5. **Missing / wrong-version binary refusal test (PR 2, F6)**: `invokeTelar` against a nonexistent or version-mismatched binary returns a hard error.
6. **Story coverage unit test (PR 3, L17, F6)**: `checkStoryCoverage({ upToMilestone: "A" })` passes when Stories 1–7 and 48–51 have passing runs and fails naming any missing `StoryId` or any non-passing scenario.

## 6. What T3 Keeps Out

- No duplicate TS wire validator or TS execution engine.
- No optional/skippable Rust runner fallback in CI.
- No query, panel, or desk expectations yet.
- Adds only one dev dependency: `fast-check`.

## 7. Builder Notes

- **BN1:** Skip an absent or empty `scenarios/config/` partition intentionally until T4 introduces it. Still fail if any registered scenario is missing or any non-empty partition has a failing run. Prove the pre-T4 `just check` path with the pinned binary.
- **N1 (CLI file args & `--version`):** Pinned T2 CLI accepts multiple explicit file paths for both `check scenario` and `scenario run` (not directories; directory expansion arrives in T4a PR 4). OQ3 (`telar --version` PR with a test pinning its stable output/parser) is the only prerequisite after T2 merges to start T3. Treat all other `telar` `stdout`/`stderr` as diagnostics.
- **N2 (refined `TypeSchema` types & lone surrogates):** Keep the `TypeSchema` implementation aligned with §9 (`FiniteNumber` for numeric bounds/literals, `ValidatorId` for `struct.validator`). `canonicalJcs` must reject lone UTF-16 surrogates (U+D800–U+DFFF) explicitly rather than letting `JSON.stringify` escape them.
- Exact lookup order for `telar-pin.json` (e.g., `TELAR_BIN` env override validated against `telar --version`, falling back to sibling workspace target binary or CI-provisioned binary) is settled inside T3 with a failing wrong-version/missing-binary test.
- Exact JSON report format shared between `run-scenarios.ts` and `check-stories.ts` (recording scenario ID, partition, stories, and exit status) is internal to `scripts/`.

## 8. Boundaries

Every outside file, process boundary, and cross-repo wire artifact crosses one typed path backed by one source of truth.

| Boundary                                                                              | Outside data                                                                                               | Single source of truth                                                                                                                                                                                                                        | Single decode / emit path                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Conformance test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Emitted `telar.spec/1` & `telar.scenario/1` JSON**                                  | JSON artifacts compiled by `modules/protocols` and `modules/scenarios` and checked/executed by `telar`     | `telar`'s published Draft 2020-12 schemas (`telar.spec.v1.schema.json`, `telar.scenario.v1.schema.json`) and canonical vectors (`examples/t2-spec-vectors.json`), pinned via `telar-pin.json` (never copied and hand-edited in `telar-guild`) | `compileSpec` is the sole RFC 8785 emitter for `TelarSpecV1`; `ScenarioBuilder.build()` is the sole emitter for `ScenarioV1`. `telar-guild` implements zero duplicate wire validators (ADR 0041); every emitted artifact is validated by the pinned `telar` binary via `PinnedTelarBin`.                                                                                                                                                                                        | PR 1 (`compile.test.ts`, binary-free): verifies every `jcsByteVectors` and `hashVectors` entry from `t2-spec-vectors.json` plus non-finite and lone-surrogate rejection. PR 2 (`builder.test.ts` & `parity.test.ts`): wraps every emitted `TypeSchema`, `NeedDecl`, `EffectDecl`, `ActionDecl`, `MessageDecl`, `BoundDecl`, `RoleView`, `openData`/`engineManagedFields`, and `ScenarioBuilder` construct in minimal scenario fixtures verified by pinned `telar check scenario` (admission/envelope) and exercises runtime value admission (such as wrong-typed `open.data`) through pinned `telar scenario run`. |
| **Pinned binary config (`telar-pin.json`) & `telar` process I/O**                     | `telar-pin.json` on disk, optional `TELAR_BIN` env override, and `telar` exit status / `stdout` / `stderr` | `TelarPinSchema` (Effect 4 `Schema.Struct` with excess-property rejection) in `modules/scenarios/lib/telar-bin.ts`                                                                                                                            | `loadTelarPin` decodes `telar-pin.json` through `TelarPinSchema` (zero `as` type assertions), resolves the executable, verifies `telar --version` against the pin (treating all other `stdout`/`stderr` as diagnostics), and returns an opaque `PinnedTelarBin`. All invocations use explicit argv (`execFileSync`/`spawnSync`, never `shell: true`).                                                                                                                           | `telar-bin.test.ts` testing valid pin, malformed/extra-key `telar-pin.json`, missing binary path, and version mismatch (all failing hard).                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Scenario run manifest & story coverage (`run-scenarios.ts` -> `check-stories.ts`)** | Scenario JSON files on disk (`id` and `stories` headers) and the run report JSON                           | `STORY_INVENTORY` (64-entry `StoryEntrySchema` table) + `ScenarioStoryHeaderSchema` + `RunReportSchema` in `modules/scenarios`                                                                                                                | `run-scenarios.ts` enumerates sorted `*.scenario.json` files per partition (`scenarios/core/`, `scenarios/config/`), runs pinned `telar check scenario` and `telar scenario run` on explicit file paths, decodes only `{ id, stories }` via `ScenarioStoryHeaderSchema` (never a second full scenario parser), and emits `RunReport`. `check-stories.ts` decodes `RunReport` through `RunReportSchema`, rejects unknown `StoryId`s, and counts only `status: "passed"` entries. | `parity.test.ts` and `stories.test.ts` verifying unknown `StoryId` (`"story-999"`) rejection, non-passing runs excluded from coverage, 64 unique stories in `STORY_INVENTORY`, and `--require-milestone A` failure when any Milestone A story is uncovered.                                                                                                                                                                                                                                                                                                                                                        |
| **`fast-check` generated scenarios**                                                  | Seeded arbitrary inputs from `modules/scenarios/lib/generators.ts`                                         | Same `ScenarioBuilder` + `compileSpec` + `PinnedTelarBin` seam as hand-authored scenarios                                                                                                                                                     | Arbitraries construct typed builder calls (never untyped JSON maps) and execute through `PinnedTelarBin`.                                                                                                                                                                                                                                                                                                                                                                       | `generators.test.ts` checks and runs 50 seeded generated scenarios through pinned `telar` within the unit budget.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## 9. Invariants as Types

Authoring types reject malformed identifiers, non-finite numbers, lone surrogates, unbound or widened aliases, and unverified binaries before JSON is emitted:

| Type                                                                           | Owner                                     | Invariants enforced at construction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Unrepresentable failure class                                                                                                                   |
| ------------------------------------------------------------------------------ | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `SchemaName`, `ProtocolName`, `StateName`, `StepName`, `RoleName`, `ClassName` | `modules/protocols`                       | Refined with published `^[a-z][a-z0-9-]*$` (`IdentifierPattern`) + `Schema.brand` (tighter than plain `NonEmptyString`)                                                                                                                                                                                                                                                                                                                                                                                                                            | Uppercase, whitespace, or punctuation identifiers passing TS and failing at `telar`                                                             |
| `CheckId`, `ActionId`                                                          | `modules/protocols`                       | Refined with `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)?$` + `Schema.brand`                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Malformed check/action IDs                                                                                                                      |
| `ScenarioId`, `StoryId`, `Sha256Hex`, `ValidatorId`                            | `modules/protocols` / `modules/scenarios` | Refined with exact published regex patterns (`^[a-z0-9][a-z0-9/_.-]*$`, `^story-(?:[1-9]\|[1-5][0-9]\|6[0-4])$`, `^[0-9a-f]{64}$`, `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*/[a-z][a-z0-9-]*/[1-9][0-9]*$`)                                                                                                                                                                                                                                                                                                                                            | Out-of-range story numbers, short hashes, or invalid validator IDs                                                                              |
| `PositiveInt` & `FiniteNumber`                                                 | `modules/protocols`                       | `Schema.Int` with `>= 1` for bounds; `Schema.Finite` for numeric literals/bounds/caps; `canonicalJcs` rejects `NaN`/`±Infinity` and lone UTF-16 surrogates, and normalizes `-0` to `0`                                                                                                                                                                                                                                                                                                                                                             | Fractional bounds, zero bounds, lone surrogates, or non-JSON numbers                                                                            |
| `TypeSchema`                                                                   | `modules/protocols`                       | Closed discriminated union matching pinned T2 `telar.spec.v1.schema.json` profile `m1` (`ref.schema`, `array.nonEmpty`, `number.{min,max}: FiniteNumber`, no `string.pattern`, `struct.validator?: ValidatorId`; `exclusiveMin`/`exclusiveMax` enter in T5 with the T5a pin)                                                                                                                                                                                                                                                                       | Field-name drift (`ref.target`, `array.minItems`), raw unrefined bounds/validator IDs, or unsupported `pattern` constraints                     |
| `CanonicalJson` & `CompiledSpec`                                               | `modules/protocols`                       | Branded `CanonicalJson` produced only by `canonicalJcs`; `CompiledSpec` built only by `compileSpec` so `specHash`, `casesHash`, and `rosterHash` always hash canonical bytes                                                                                                                                                                                                                                                                                                                                                                       | Hashing non-canonical JSON or mismatched `cases`/`roster` hashes                                                                                |
| `ScenarioBuilder<Cases, Seats>` & `StepExpect<Cases, Seats>`                   | `modules/scenarios`                       | `const Alias` + `LiteralAlias<Alias>` rejects widened `string` aliases; `answer` has a no-bind overload leaving `<Cases, Seats>` unchanged and a bind overload requiring `options.bind: LiteralBindMap<Cases, Bind>` whose newly bound aliases are derived strictly via `BoundCasesFrom<Bind>` / `BoundSeatsFrom<Bind>` from actual descriptors; every alias-bearing input and every alias reference in `StepExpect` is constrained to `Cases` / `Seats`; no untyped public `step(...)` method exists (negative tests use a test-local raw helper) | Typos, widened `string` aliases, unconstrained `answer` bind widening, or unbound `$case`/`$seat` aliases in authored scenarios or expectations |
| `PinnedTelarBin`                                                               | `modules/scenarios`                       | Opaque handle constructible only after `TelarPinSchema` decode and `telar --version` check succeed                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Invoking an unpinned, wrong-version, or missing `telar` binary                                                                                  |
| `ScenarioRunRecord`                                                            | `modules/scenarios`                       | Discriminated union: only `{ status: "passed", id, stories }` carries credited `stories`; `failed` and `unsupported` variants cannot be passed to coverage credit                                                                                                                                                                                                                                                                                                                                                                                  | Counting skipped, failed, or unsupported runs toward `N/64`                                                                                     |

## 10. Size Plan

Estimated total: **~2,400 changed lines** across **3 dependency-ordered PRs**, each at most 1,000 changed lines and independently green on `just check`:

| PR    | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Est. changed lines | Independent proof (`just check`)                                                                                                                                                                      |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | `modules/protocols` pattern-branded IDs, `ValidatorId`, `PositiveInt`, `FiniteNumber`, profile `m1` `TypeSchema` AST, typed spec builders, RFC 8785 `canonicalJcs` (with lone-surrogate & non-finite rejection) + 64-hex SHA-256 `compileSpec`, and `compile.test.ts`                                                                                                                                                                                                                                                                                                           |               ~750 | Binary-free: byte-for-byte `jcsByteVectors` and 7-vector `hashVectors` parity + lone-surrogate/non-finite rejection green                                                                             |
| **2** | `modules/scenarios` `ScenarioBuilder<Cases, Seats>` + `StepExpect<Cases, Seats>` (no untyped `step`; descriptor-derived `answer` binding with no-bind overload), reusable templates, `TelarPinSchema`, `PinnedTelarBin`, `telar-pin.json` (pinned to T2 + `--version` + CI provisioning), `builder.test.ts` (including T2-contract emitted-wire spec shape matrix in minimal scenario fixtures + `@ts-expect-error` unbound/widened alias and no-bind `answer` proofs), and `parity.test.ts` (splitting `check scenario` admission from `scenario run` runtime value admission) |               ~850 | Emitted-wire matrix and scenarios pass pinned `telar check scenario` and `telar scenario run`; malformed envelopes, wrong-typed `open.data`, unbound aliases, and missing/mismatched binary fail hard |
| **3** | `fast-check` devDependency, `generators.ts`, 64-entry `stories.ts`, `config-pack.ts` stub, `scripts/run-scenarios.ts` (explicit sorted file paths), `scripts/check-stories.ts`, `justfile` targets, `generators.test.ts`, and `stories.test.ts`                                                                                                                                                                                                                                                                                                                                 |               ~800 | 50 seeded generated scenarios run under unit budget; story coverage gate passes and skips empty `scenarios/config/` per BN1                                                                           |

## 11. Decided Cross-Slice Contracts

- **OQ3 (Decided):** `telar --version` lands as a small PR in `telar` right after T2 merges, before the T3 builder starts, so `telar-pin.json` verifies one stable command. Directory arguments land in T4a; until then, T3's `scripts/run-scenarios.ts` passes explicit sorted `*.scenario.json` file paths.
