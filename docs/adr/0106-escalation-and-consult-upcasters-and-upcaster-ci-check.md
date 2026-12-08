# Escalation and consult upcasters and the upcaster CI check

2026-12-08 · outcome c-000660 (design f-024450, go f-024480), after [ADR 0105](0105-a-consult-or-escalation-that-waits-on-another-case-answers-await.md) added the required `awaits` field to `escalation` and `consult` without upcasters, leaving open escalations such as `c-000638` pinned with `PINNED ... awaits: missing field "awaits"`. Amends [ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md) and [ADR 0105](0105-a-consult-or-escalation-that-waits-on-another-case-answers-await.md).

Telar applies `engineManagedFields.default` only when opening a new case, never when an already-open case adopts a new spec version. Adding a required data field with an engine default still pins every open case of that protocol unless the protocol declares a registered upcaster that populates the field.

- **Per-protocol upcasters for `escalation` and `consult`.** `modules/protocols/lib/upcasters.ts` exports `escalationUpcaster` (`guild/upcaster/escalation/1`), `consultUpcaster` (`guild/upcaster/consult/1`), and `GUILD_UPCASTERS` containing all four guild upcasters (`outcome`, `conversation`, `escalation`, `consult`). `escalationUpcaster` runs the shared `upcastDecisionRows` helper (same trail-provenance rules as `conversationUpcaster`) and initializes a missing `awaits` field to `[]`. `consultUpcaster` initializes a missing `awaits` field to `[]`. Both preserve existing `awaits` values and every other field unchanged.
- **Single registration list.** `installation/entry.ts` registers `upcasters: GUILD_UPCASTERS`, eliminating the duplicated per-upcaster list.
- **Engine defaults do not exempt a new required field.** Only `t.optional(...)` fields require no upcaster. Every non-optional field (`optional !== true`) on a compiled protocol data schema must be accounted for.
- **Upcaster CI check inside `just lint`.** `lint/protocol-data-baseline.json` records each compiled protocol across default and federated specs as `{ required, upcasted }` (sorted, disjoint). `lint/check-upcasters.ts --check` runs inside `just lint` (no new just recipe, per [ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)) and verifies:
  1. The baseline matches every compiled non-optional protocol data field exactly, failing on unlisted required fields (even with engine `{ default }`) or stale entries.
  2. When `UPCASTER_BASE` is set (`.github/workflows/ci.yml` sets `HEAD^1` on `pull_request` and `push`, and fetches `origin/main` with `UPCASTER_BASE=origin/main` on `workflow_dispatch`), or by default against `git merge-base origin/main HEAD` on local `just lint` when available, no field may be added to `required` on a protocol already present in the base commit's baseline (new protocols may set initial `required`; removing or relaxing fields to optional may shrink `required`).
  3. Every declared `protocol.upcaster` is registered in `GUILD_UPCASTERS`, and for every protocol with non-empty `upcasted`, a declared upcaster runs across every spec variant on baseline seeds, already-upcasted preservation seeds, incremental single-field seeds, and base-shaped seeds (`facts: []`), verifying every output against the compiled data schema, non-mutation of all pre-existing keys (including earlier-migrated fields), and idempotence.

## Why

Manual discipline alone allowed ADR 0105 to ship without upcasters for `escalation` and `consult`, stranding open escalations on the live trail. A committed monotonic baseline plus synthetic seed execution in `just lint` catches both missing upcasters and stale upcasters on protocols that already declare one, runs identically locally and in CI, adds no `just` recipe, and stays outside `scripts/check-thin.sh`.

## Consequences

- Open pre-0.30.0 `escalation` and `consult` cases adopt the current spec with `awaits: []` and zero `PINNED` lines on `telar check`.
- Any future PR that adds a required data field to an existing protocol must add it to `upcasted` in `lint/protocol-data-baseline.json` and update that protocol's registered upcaster to populate it, or make the field `t.optional(...)`.
- Scenarios `guild/story-12-upcast-moves-a-pre-awaits-consult-and-escalation`, `guild/story-12-upcast-moves-an-escalation-with-an-old-decision-row`, `guild/story-12-upcast-moves-a-closing-escalation`, and `guild/story-12-upcast-moves-an-asked-consult` (plus their mutants without each upcaster) prove both upcasters. `tests/upcasters-check.test.ts` and `tests/host.test.ts` prove the lint check and `telar check` behavior.

## Status

Accepted
