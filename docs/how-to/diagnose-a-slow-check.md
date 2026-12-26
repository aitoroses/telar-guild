# Diagnose a slow check

Locate a slow recipe, remove repeated setup and show that the same scenarios,
exploration and host behavior still pass.

## What it assumes

Use the [repository setup](../../AGENTS.md) and start in the repository root.
Read [Three layers](../learn/why-guild.md#three-layers) and
[Seating and runners](../learn/configuration-and-seating.md#seating-and-runners)
before changing a host fixture.

## 1. Read the plan and the timing lines

```sh
just test --plan
time just check
```

Save the plan, exit status and `[check]` lines. For a background run,
collect the result from the task handle or use `wait "$pid"` in the shell
that launched the job and saved `$!` as `pid`. A process search such as
`pgrep -f 'just check'` can match the waiting shell itself or a different
checkout. Report any delay collecting the result separately.

The local timer spans formatting,
lint, type checking, tests and hygiene. A notice names the recipe running
when the total reached 60 seconds. Compare the individual durations before
picking the slow step. The [timer decision](../adr/0140-report-slow-checks-on-the-command-that-runs-them.md)
explains why this notice preserves the exit code.

A passing test can still fail the run. The [Vitest reporter](../../lint/vitest-half-timeout.ts)
flags a test that exceeds half its timeout. Reproduce it alone and with its
neighbors. Keep the timeout fixed. When the test covers several transitions,
give each transition a named assertion at its own checkpoint.

## 2. Reproduce the same workload

```sh
time just test --all
```

This measures the full test phase, even on a clean checkout. For a whole
check comparison, use `time just check` with matching plans. A scoped plan
can select just the docs tests. A full plan includes installation checks
and both Vitest projects. See the [selection rules](../../scripts/test.sh).

Record the [Telar pin](../../telar-pin.json), commit, local edits, machine
and worker count. Keep the first download and build separate from warm runs.
If worker settings differ, repeat both revisions with the same limit.
For example, to compare four workers on both revisions, run

```sh
time env VITEST_MAX_WORKERS=4 just test --all
```

To compare the complete local path, run three warm repetitions on each revision.

```sh
GUILD_TEST_CHANGED=. just test --plan
time env GUILD_TEST_CHANGED=. VITEST_MAX_WORKERS=4 just check
```

Check that the plan says `all`. The [local runner](../../scripts/test.sh)
overlaps the installation scenarios and exploration with both Vitest projects.
The two commands read the same checked bundle and write to independent scratch
directories. Sharing a writable installation would make results depend on timing.
[The parallel helper](../../scripts/parallel.sh) waits for both, groups each
command's output and returns the first failure in declaration order.
[The failure controls](../../scripts/check-test.sh) exercise both exit paths.
Compare wall time with the slower branch, then check for contention if individual
tests slow down. Scoped runs keep their existing selection and execution order.

In [CI](../../.github/workflows/ci.yml), reproduce the exact recipe, shard and
worker flags from the notice. The jobs run in parallel. Compare the slowest
job with its own previous duration.

## 3. Follow the expensive step

| Observation                                 | What to inspect                                                                                                                                                                                           | What must still run                                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The installation takes a long time to start | The [build script](../../scripts/build-installation.sh) renders the module and declarations together, checks their bytes and builds with the pinned CLI.                                                  | A stale artifact fails before scenarios start. The local [installation run](../../scripts/explore.sh) shares that preflight between scenarios and exploration. |
| The installation suite is slow              | A local `just check` prints `installation preparation: N s` and `installation scenarios: N s` on stderr, grouped under the installation job, beside the existing `explore depth` line. Compare the three. | Whole seconds: a difference under one second is invisible. CI runs the suites singly and prints no label.                                                      |
| Exploration dominates                       | Compare depth, scenarios, roots, worlds, violations and budget hits in the summary.                                                                                                                       | Keep the [selected depth](../adr/0087-just-check-explores-at-the-deepest-depth-that-fits.md). A smaller search can hide the regression.                        |
| Vitest spends time starting processes       | Count Telar and Git launches per test. The full local run schedules both projects in one worker pool. Check [worker defaults](../../vitest.config.ts) before adding workers.                              | Preserve project setup, file isolation and the half-timeout reporter. Each worker can start more processes.                                                    |
| A lint fixture starts a tool per input      | See how the [rule tests](../../tests/rules.test.ts) group fixtures into projects.                                                                                                                         | Match the file and diagnostic for each invalid input. Check clean inputs too.                                                                                  |
| Release checks repeat                       | Inspect the [release proof key](../../scripts/check-release-cut.sh) and [reuse decision](../adr/0140-report-slow-checks-on-the-command-that-runs-them.md#reusing-release-checks).                         | A failed proof cannot populate the local cache. CI runs the upstream suite.                                                                                    |

## 4. Share setup without sharing a live host

The [global setup](../../tests/lib/host-global-setup.ts) prepares one checked
template. The [host harness](../../tests/lib/host-harness.ts) copies it for
each world. Put common setup in the template. Give each world its own home,
origin, configuration and runtime log. A test of update or admission still
needs to exercise that command.

Within one workflow, a checkpoint remembers the promise for an earlier
transition. A later test can run alone and reach that transition itself.
See the [ACP runtime tests](../../tests/host-acp-runtime.test.ts). Run a single
test by name, then the whole file to catch order dependencies.

```sh
pnpm exec vitest run --project repo tests/host-acp-runtime.test.ts -t 'records the turn'
pnpm exec vitest run --project repo tests/host-acp-runtime.test.ts
```

## Complete result

Alternate base, change, change, base. Record all four wall times, the plan,
the commands, the cache state and the worker limits. Compare Vitest files and
tests, scenarios, trail proofs and the exploration summary. Explain any change
in counts. Report the focused example separately from the full run. Finish
with `just check` and name any step that still triggers a notice.
