# just check explores at the deepest depth that fits

2026-12-06 · User decision (2026-12-05, the explore performance design, the guild follow-up).

Every change runs `telar explore`, as deep as the budget allows ([telar ADR 0035](https://github.com/aitoroses/telar/blob/main/docs/adr/0035-an-installation-proves-its-protocols-can-move-by-exploring-from-its-scenarios.md), [telar ADR 0054](https://github.com/aitoroses/telar/blob/main/docs/adr/0054-explore-starts-from-every-batch-of-the-seed.md)):

- **One depth, one home.** `explore_depth` at the top of the `justfile` is the only place the depth lives. `just test-ci explore` runs `scripts/explore.sh {{ explore_depth }}`, which runs `telar explore --depth <depth>` in `installation/` with the pinned telar and prints one line: the depth, its time in seconds and its scenarios, roots, worlds, violations and budget hits. It prints each violation as compact JSON and adds the line to the job summary.
- **In `just check` and on every change.** `just test` runs the `explore` suite next to `modules`, `repo` and `scenarios`, so `just check` runs it locally. CI runs it as the `telar (explore)` entry of the `telar` matrix in `ci.yml`, in parallel with the other jobs. No path filter remains. The docs-only skip that every `telar` job has applies to it too. This ends the exception [ADR 0083](0083-explore-runs-in-ci-on-protocol-and-pin-changes.md) made to running the same checks locally and in CI ([ADR 0040](0040-ci-and-scripts-follow-the-codes-organization.md)).
- **Any violation fails.** `telar explore` exits 1 on a violation and the script exits with its code. Nothing filters, allowlists or exempts a report. Budget hits are reported, but only violations fail.
- **A budget of 150 s, a timeout of 3 minutes.** CI wall time is its slowest job, `telar (test-rest)`, at 201 to 251 s on main. The explore job's wall is held at 150 s, 25 % under test-rest's fastest run, so it adds nothing to CI wall time. Its run step times out at 3 minutes. The job keeps the 9 minutes of the other `telar` jobs, because telar's `ci-lint` requires a literal job timeout of at most 10 minutes in a workflow that runs on every pull request ([telar ADR 0052](https://github.com/aitoroses/telar/blob/main/docs/adr/0052-ci-workflows-hold-a-fast-shape.md)). The step reads `timeout-minutes: ${{ matrix.timeout }}`, and only the explore entry sets 3.
- **The deepest depth that fits.** `explore_depth` is the deepest depth whose median of 3 CI runs is at most 150 s and whose slowest run is under 180 s. The pull request that sets it records the median and spread of 3 CI runs per depth.

## Why

telar 0.17.0 made explore 74 to 88 times faster, so explore fits a check that runs on every change. Under ADR 0083 a violation from a change outside `modules/protocols/**` and `telar-pin.json` went unseen, because a scenario, a fill or the installation can strand a case too.

## Consequences

- When the pack outgrows the budget, the explore job times out and the check fails. The change that caused it fixes it, by making explore faster or by lowering `explore_depth` with the measurement. The timeout is never raised.
- The depth is fixed in the `justfile`. Nothing chooses it at run time.

## Status

Accepted
