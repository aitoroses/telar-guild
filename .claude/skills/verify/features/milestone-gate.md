# Milestone A gate

The gate is `just test-ci scenarios`, which runs `telar test` in `installation/`, followed by the story coverage test in `modules/scenarios/tests/stories.test.ts`. `telar test` runs every scenario the installation's `test` returns (`SCENARIO_PACKS` in `installation/entry.ts`) concurrently, each on a fresh trail with replay, and checks each trail proof's rows. It fails on any failing or unsupported scenario, so a story counts when a scenario that names it is in that list. The coverage test requires every story up to Milestone B.

## Sub-features

- `gate-run` covers `telar test`, which loads the guild installation from `installation/telar.config.ts` as the `guild` plugin for every scenario and keeps no files.
- `gate-stories` covers the story coverage test, which reads the same list through the installation's `install:test` point.
- `gate-ritual` covers ritual cases forming a linked series in which a closed predecessor is visible through the lineage view (Story 6).
- `gate-bounds` covers the shared exchange budget with area overrides (alpha 2, beta 50), the closing limit, and a Hold that does not abort.
- `gate-brief` covers Brief validator parity: a bad `optionId` and duplicates are rejected, and a valid `pr-ref` Brief renders.

## How to get to it (user POV)

- A contributor runs `just check`, which includes `just test-ci scenarios`. CI runs it in the `scenarios` leg of its `telar` matrix job (`.github/workflows/ci.yml`).
- `$V gate` runs the same two steps and keeps their output as evidence.

## Driving it with verify.sh

Preconditions: `$V doctor` prints zero `FAIL` lines, and `E=$($V evidence)` is set.

- **Gate.** Run `$V gate`. At pin 5b66472 it prints 69 `PASSED test <n> (…, replay ok)` lines, 7 `PROVED` lines, `TESTED guild (69 scenarios, 7 trail proofs)`, the coverage test's `Tests  7 passed (7)`, and `evidence: $E/gate.txt (exit 0)`. Any `FAILED` or `UNSUPPORTED` line, or exit 1, fails the gate.
- **Ritual, bounds and Brief.** `PASSED test 7 (guild/story-6-ritual-series, 10 steps, replay ok)`, `PASSED test 9 (guild/per-scope-bounds-and-closing-limit, 27 steps, replay ok)` and `PASSED test 10 (guild/brief-validator-parity, 7 steps, replay ok)`. Their expectations are in `modules/scenarios/lib/tracer-stories-5-6.ts` and `tracer-bounds-brief.ts`.

## Gotchas

- `telar test` keeps its trails in memory. A fact a journey needs is asserted in the scenario's `expect` blocks or in a named trail proof, which `telar test` checks.
- A changed pack needs `bash scripts/build-installation.sh` first. `just test-ci scenarios` refuses a stale `installation/installation.mjs`.
- A story whose scenario is `UNSUPPORTED` or fails replay is not credited, and it fails the gate.
