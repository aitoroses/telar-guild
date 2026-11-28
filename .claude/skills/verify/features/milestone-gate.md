# Milestone A gate

The gate is `just scenarios` followed by `just stories`. It materializes every pack in `GENERATED_SCENARIO_PACKS` into a temporary git-ignored `.telar/run-*` directory, adds committed `scenarios/core/*.scenario.json` (refusing duplicate ids) and `scenarios/config/*.scenario.json`, and runs each scenario in the pinned telar with a fresh SQLite trail and a separate replay process. A story counts only when a scenario that names it passed in that same run. Milestone A requires Stories 1 to 7 and 48 to 51.

## Sub-features

- `gate-run` covers `just scenarios`, which materializes generated core packs into `.telar/run-*`, runs core scenarios without a plugin and config scenarios with the stdio guild-config plugin, deletes `.telar/run-*` and its temp trails on exit, and writes `.telar/run-report.json`.
- `gate-stories` covers `just stories`, which runs `--require-milestone A` from a live run and refuses `--report` as input.
- `gate-ritual` covers ritual cases forming a linked series in which a closed predecessor is visible through the lineage view (Story 6).
- `gate-bounds` covers the shared exchange budget with area overrides (alpha 2, beta 50), the closing limit, and a Hold that does not abort.
- `gate-brief` covers Brief validator parity: a bad `optionId` and duplicates are rejected, and a valid `pr-ref` Brief renders.

## How to get to it (user POV)

- A contributor runs `just check`, which includes `scenarios` and `stories`. CI runs `just scenarios && just stories` in the `scenarios` leg of its `check` matrix job (`.github/workflows/ci.yml`).
- `$V gate` runs the same two recipes and keeps their output as evidence.

## Driving it with verify.sh

Preconditions:

- `$V doctor` prints zero `FAIL` lines (every check line starts with `OK`), and `E=$($V evidence)` is set.

- **Gate.** Run `$V gate`. It ends with `Story coverage: 18/64`, a list of the 46 uncovered stories from later milestones, and `evidence: $E/gate.txt (exit 0)`. Any `Missing stories for milestone A:` line, or exit 1, fails the gate.
- **Ritual, bounds and Brief.** Run `$V gen`, then `$V drive .telar/verify/scenarios/core/0{6,8,9}-*.scenario.json`. Each prints `PASSED … replay ok`. For bounds, `jq -c 'select(.kind=="step-taken") | [.case_id,.payload.step,.payload.to]' $E/guild-per-scope-bounds-and-closing-limit/facts.jsonl` shows where each conversation stopped.

## Gotchas

- `just scenarios` deletes both its materialized `.telar/run-*` directory and its temporary trails on exit. To inspect a scenario or its trail, run `$V gen` and `$V drive`.
- `just stories` reruns the whole suite, because it never trusts a saved report. The gate takes about 4 s with a warm binary.
- A story whose scenario is `unsupported` (exit 2) or fails replay is not credited, even when `scenario run` printed `PASSED`.
