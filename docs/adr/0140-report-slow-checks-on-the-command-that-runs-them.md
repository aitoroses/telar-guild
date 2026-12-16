# Report slow checks on the command that runs them

2026-12-16 · User decision on local and CI feedback. Amends [ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md).

## Decision

Use the same [timer](../../scripts/check.sh) around the local `just check`
and each CI recipe. At 60 seconds it reports the active command, the delay
it adds to every edit, and the exact flags for reproduction. Compare the
same suite and cache state before and after removing repeated work. CI
jobs run in parallel. Runner setup and queueing are outside the timer.

Keep the per-test failures. The new duration notice preserves the command's
exit code while we collect evidence on pull requests and releases.

## Reusing release checks

The upstream release suite runs against a pinned checkout and a simulated
service. Local lint can reuse a pass for identical inputs. The [key](../../scripts/check-release-cut.sh)
covers the pin, suite, workflow files, wrapper, platform and tool versions.
A failed run never writes a pass. CI always runs the suite. Guild's own
workflow checks always run in both environments.

## Status

Accepted
