# guild opens a pin-bump PR for each telar release

2026-12-06 · outcome c-000385 (design f-013536, accepted by the lead in f-013556); [telar ADR 0060](https://github.com/aitoroses/telar/blob/main/docs/adr/0060-a-green-merge-to-main-releases-telar.md).

A guild outcome that needed a telar fix waited for a person to bump `telar-pin.json`, `package.json` and `pnpm-lock.yaml` by hand after telar released. telar now releases itself on a green merge to main (telar ADR 0060), and guild follows on a schedule:

- **`scripts/bump-telar-pin.sh` writes a pin only from verified assets.** It reads telar's latest release and stops when it is not newer than the pinned tag, or when a target's asset or the npm package is not published yet. It downloads each target's asset, checks its build attestation from telar's `release.yml` at the tag commit with self-hosted runners denied, as `resolvePinnedTelarBin` does ([ADR 0041](0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)), and records its sha256. Only then does it write `telar-pin.json`, run `pnpm add -D telar@npm:@aitoroses/telar@<version>` and rebuild the installation. `--dry-run` prints the new pin's diff and writes nothing.
- **`.github/workflows/telar-pin.yml` runs it every 10 minutes and on dispatch.** The schedule opens one PR per new release on the branch `telar-pin/<tag>`, closes older open pin-bump PRs as superseded, and dispatches `ci.yml` on the branch, because a PR opened with `GITHUB_TOKEN` starts no `pull_request` run. A dispatch defaults to `dry_run`. Both repos have no secrets, and `GITHUB_TOKEN` cannot reach across repositories, so guild pulls.
- **The PR body records `merge-to-PR`:** the minutes from the telar merge, the committer date of the tag commit's first parent, to the PR.
- **A pin-bump PR is never merged automatically.** A person or a guild outcome merges it once its CI is green, and fixes on its branch whatever the new telar breaks. Installing telar stays `telar upgrade`.

## Status

Amended

## Amended

Successor: [ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md).

The pin-bump PR now opens on `auto/telar-pin/<tag>`, and telar's shared release workflow merges it once its dispatched `ci.yml` run is green. The bump also moves `release.yml`'s call of that workflow to the new tag's commit.

Amended in place 2026-12-08 (outcome c-000683): `.github/workflows/telar-pin.yml` also triggers on `push` to `main` touching `telar-pin.json`, alongside the 10-minute schedule and manual dispatch. Each non-`dry_run` run reads `main`'s current `telar-pin.json` via the GitHub API and sweeps all open same-repo `auto/telar-pin/<tag>` PRs authored by `github-actions[bot]` (paginated) whose `<tag>` is at or below `main`'s pinned tag, closing them and deleting their branches even when no newer pin PR is opened. When `main` already pins the latest telar release or newer, the workflow skips tool setup and PR creation, and it re-checks `main`'s `telar-pin.json` right before pushing a new pin PR.
