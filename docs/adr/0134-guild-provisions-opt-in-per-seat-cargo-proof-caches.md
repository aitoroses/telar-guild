# Guild provisions opt-in per-seat Cargo proof caches under the granted cache root

Architect and Lead, 2026-12-14. Extends [ADR 0132](0132-repositories-own-their-working-instructions.md).

## Context

Sharing one Cargo target directory across concurrent Rust proof seats (`builder`, `verifier`, `reviewer`, `architect`) causes binary overwrites across revisions, while writing targets under private temporary directories escapes Telar's measured disk budget. Provisioning one target file per seat by hand does not scale across ephemeral seats and retries, and `workspaceCacheFiles` expands `{{cache}}` per repository rather than per seat.

## Decision

Keep ownership split across three layers:

1. **Guild owns opt-in per-seat placement.** Projects opt in explicitly with `projects[].cargoProofCache: true` (off when absent or `false`, leaving adopted rules unchanged). Automated proof roles on opted-in projects must use `guild/runtime/acp/1` (checked across effective seating including fallbacks at admission) and must not set static `CARGO_TARGET_DIR`, `CARGO_BUILD_BUILD_DIR`, or `CARGO_BUILD_TARGET_DIR` overrides. On every eligible start, Guild derives `R = <roots/cache>/<project>/cargo-target-<seat>` from the canonical unsigned 64-bit `s-<digits>` seat id (minimum width 6), checks every prefix with `powers.files.checkWritable`, materializes `R` and reserved empty children (`intermediates`, `darwin-check`, `isolated`, `isolated/intermediates`, `isolated/darwin-check`) using standard `CACHEDIR.TAG` ownership markers without adopting unowned or mismatched paths, merges absolute `CARGO_TARGET_DIR` (`R`) and `CARGO_BUILD_BUILD_DIR` (`R/intermediates`) into a fresh launch environment, appends a short allocation receipt to the prompt prefix, and reuses the same derivation in `resumeCmd` through `read` and `roots` only.
2. **Telar and F2 stay tool-agnostic and own accounting and retirement.** Keeping all auxiliary Cargo output under the single parent `<project>/cargo-target-<seat>` matches Telar's `ended-seat` declaration template (`grantee: "guild"`, `root: "cache"`, `owner: "ended-seat"`) and ensures every byte is counted once in `telar status --json`. Guild never deletes cache trees on seat `end`, never enables `disposableCaches` while Telar keeps reclamation inactive (`DISPOSABLE_CACHES_INACTIVE`), and never emits an ended-seat eligibility verdict.
3. **Repositories own local Cargo commands and preflight checks.** Each repository's `AGENTS.md` and scripts verify exact physical equality against the assigned paths via `cargo metadata --offline --no-deps --format-version 1`, including subprocesses, fixtures, Apple lint (`R/darwin-check`), and isolated checkouts (`R/isolated`), and stop before compilation on any conflict or sandbox block.

## Consequences

- Concurrent Rust proof seats on different revisions keep isolated targets and intermediates without manual provisioning, while disabled projects, manual seats, and non-proof roles stay untouched.
- Until F2.5 activates reclamation, warmed targets (roughly 8–9 GiB per seat) accumulate inside `roots/cache`, so teams must cap concurrency (`slots.build`) and monitor headroom in `telar status --json`.

## Status

Accepted
