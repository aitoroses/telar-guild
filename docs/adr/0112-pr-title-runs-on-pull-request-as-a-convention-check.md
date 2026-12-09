# pr-title runs on pull_request as a convention check

2026-12-09 · outcome c-001047 (design f-038183, lead decision f-038688); amends [ADR 0111](0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md).

`.github/workflows/pr-title.yml` failed at startup on public repositories without a GitHub Actions `pull_request_target` event policy and was disabled manually. The workflow now triggers on `pull_request` as a convention check at the same trust level as every other CI check in this repository:

- **`pull_request` trigger and honest trust model.** `.github/workflows/pr-title.yml` triggers only on `pull_request` (`types: [opened, edited, synchronize, reopened]`) with no `pull_request_target` trigger and no `zizmor: ignore` comment. Under `pull_request`, GitHub runs the workflow file from the PR merge commit; a PR that edits `.github/workflows/pr-title.yml` shows that edit in its diff for review. `pr-title` is a convention check for Release Please squash titles, not a security boundary. A stronger attestation that the PR cannot modify the workflow definition itself would require `pull_request_target` with a repository Actions event policy or an organization required workflow, which is out of reach today.
- **Base-pinned validator checkout and read-only permissions.** The workflow keeps `permissions: { contents: read }`, pins `actions/checkout` to `ref: ${{ github.event.pull_request.base.sha }}` with `persist-credentials: false`, `sparse-checkout: scripts/check-pr-title.sh`, and `sparse-checkout-cone-mode: false`, and passes `github.event.pull_request.title` via `env.PR_TITLE` to `bash scripts/check-pr-title.sh`. Fetching `scripts/check-pr-title.sh` from `base.sha` means a PR cannot silently loosen the title rule by editing the validator script, while keeping one shared validator across `pr-title.yml`, `telar-pin.yml`, and `tests/check-pr-title.test.ts` ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
- **`ci-lint.sh`-compliant PR-scoped concurrency.** `concurrency.group` uses `ci-${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.sha || github.event.pull_request.number }}` with `cancel-in-progress: true`, satisfying pinned telar's `scripts/ci-lint.sh` concurrency check while still keying PR runs by PR number so fork PRs with identical branch names never cancel each other.
- **Updated rollout prerequisites.** No GitHub Actions event policy is needed. After this change merges to `main`, the chief of staff re-enables `.github/workflows/pr-title.yml` and verifies a guild PR gets a passing `pr-title` check. Do not create a `main` repository ruleset requiring `pr-title` until bot release PRs report Commit Status `pr-title` (tracked in `c-001021`).

## Why

GitHub's default policy blocks `pull_request_target` workflows on public repositories unless an explicit repository Actions event policy is created, causing `pr-title` to fail at startup. The purpose of `pr-title` is keeping squash-merged PR titles compatible with `release-please` — the same CI convention trust level as `ci.yml`. Switching to `pull_request` removes the Actions event policy prerequisite and the `zizmor` trigger suppression, while sparse-checking out `scripts/check-pr-title.sh` at `github.event.pull_request.base.sha` still ensures the unmodified base validator script evaluates `env.PR_TITLE`.

## Consequences

- `.github/workflows/pr-title.yml` runs on contributor PRs without a repository Actions event policy or `zizmor` ignore comments.
- Because `pull_request` runs the workflow definition from the PR merge commit, `pr-title` shares the trust model of guild's other `pull_request` workflows: workflow changes are caught in PR review, while `scripts/check-pr-title.sh` is checked out from `github.event.pull_request.base.sha`.
- Re-enabling the disabled workflow happens after this change merges to `main`, and the `main` repository ruleset requiring `pr-title` remains deferred until bot release PRs report Commit Status `pr-title`.
- [ADR 0111](0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md) is amended.

## Status

Accepted
