# Explore runs in CI on protocol and pin changes

2026-12-05 · User decision (2026-12-05, the production-ready design, outcome 6).

`telar explore` checks that every world a scenario can reach in a few steps can still move ([telar ADR 0035](https://github.com/aitoroses/telar/blob/main/docs/adr/0035-an-installation-proves-its-protocols-can-move-by-exploring-from-its-scenarios.md), [telar ADR 0054](https://github.com/aitoroses/telar/blob/main/docs/adr/0054-explore-starts-from-every-batch-of-the-seed.md)). guild runs it this way:

- **Depth 1, in CI only.** The `telar (explore)` job of the `explore` workflow runs `just test-ci explore`, which runs `scripts/explore.sh`. The script runs `telar explore --depth 1` in `installation/` with the pinned telar and prints one line: its time in seconds and its scenarios, roots, worlds, violations and budget hits. It prints each violation as compact JSON and adds the line to the job summary.
- **Only when protocols or the pin change.** The workflow's `paths` filter runs it on a pull request or a push to `main` that touches `modules/protocols/**` or `telar-pin.json`. A new telar changes the explorer, so a pin bump runs it too. Otherwise the workflow does not run. It is its own workflow because a job in `ci.yml`, which runs on every pull request, may take at most 10 minutes, and a path-filtered workflow may take longer ([telar ADR 0052](https://github.com/aitoroses/telar/blob/main/docs/adr/0052-ci-workflows-hold-a-fast-shape.md)). Its job allows 25.
- **Not in `just check`.** `just check` runs the same suites it ran before. Explore is the one deliberate exception to running the same checks locally and in CI ([ADR 0040](0040-ci-and-scripts-follow-the-codes-organization.md)).
- **Violations are fixed or reported, never exempted.** A violation fails the job. Explore reads the committed `installation/` as it is, and nothing filters or downgrades its report.

## Why

Before this, a person checked by hand that a protocol change could still move. Explore on the guild pack is too slow for `just check`. On guild f66d71d with telar 0.16.0, depth 1 took 355 s single-threaded at load 8 to 11, over 127 scenarios, 2,003 roots and 4,237 worlds with 0 budget hits. Under a load of 30 to 40, depth 1 took 707 s and depth 2 took 2,709 s, so no depth fits `just check`. Depth 1 fits a 25-minute CI job, and only changes to protocols or to telar can change what it finds.

## Consequences

- The first run found one violation on `main`: `t8/pr1-reading-proof-lowering` stranded its probe `parent` case in `open` at root `b-000001`. explore calls a case stranded when it is open and no active seat owes it anything, with no open child, receipt, message move or awaited check. The probe parent only waited for reading children that later host acts open, and explore cannot take host acts. The probe now has a `drop` step from `open` to `done` that the lead answers, as the real pack keeps a waiting case owned. The scenario never answers it.
- Explore speed and any depth above 1 are out of scope. A later change raises the depth.
- Budget hits are reported, but only violations fail the job.

## Status

Superseded

## Superseded

Successor: [ADR 0087](0087-just-check-explores-at-the-deepest-depth-that-fits.md).

Explore now runs on every change, in `just check` and in `ci.yml`, at the depth `explore_depth` sets.
