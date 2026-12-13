# Guild ships adapters for tools telar/std does not ship

2026-11-30 · [telar#206](https://github.com/aitoroses/telar/issues/206) (W55).

## Context

[ADR 0002](0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md) placed the way of working and generic world adapters in `telar-guild`, while `telar` stayed agnostic to non-standard tools ([telar ADR 0046](https://github.com/aitoroses/telar/blob/main/docs/adr/0046-seat-runners-are-world.md)). Previously, `bb` was hardcoded in `telar`, tying core releases to a non-standard CLI.

## Decision

- `telar-guild` ships world adapters for tools `telar/std` does not ship, starting with `guild/runner/bb/1` in `modules/world/runners/bb.ts` (with CLI argument builders and parsers in `modules/world/runners/bb-cli.ts`).
- `guild` registers `bbRunner` on `defineInstallation({ capabilities: ["process"], runners: [bbRunner] })`, selects `guild/runner/bb/1` as its default seating runner, and derives the `guild` grantee's `process` grant (`{ executable: options.bin ?? "bb", argsPrefix: ["thread"] }`) from effective seating.
- Generated `installation/installation.d.mts` exports `Seating` as a discriminated union over `guild/runner/bb/1` (`BbOptions`) and `telar.std/runner/claude-code/1` so mistakes fail in the editor and `telar check`.
- `docs/reference/runners.md` is generated from `BbOptionsSchema` and checked in `just check`.

## Consequences

- `telar` carries no `bb` code; teams using `guild` keep `bb` as the default runner with zero team-side runner code.
- Any team config may still pick `telar.std/runner/claude-code/1` per role, and guild derives the matching `telar.std` `claude` process grant automatically.

## Status

Accepted

Successor: [ADR 0129](0129-the-bb-runner-is-unregistered-and-bb-stays-a-surface.md)
