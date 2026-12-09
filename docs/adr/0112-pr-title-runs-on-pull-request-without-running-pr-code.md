# pr-title runs on pull_request without running PR code

2026-12-09 · outcome c-001047 (design f-038183); amends [ADR 0111](0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md).

`.github/workflows/pr-title.yml` failed at startup on public repositories without a GitHub Actions `pull_request_target` event policy and was disabled manually. The workflow now triggers on `pull_request` while still checking out and running zero PR code:

- **`pull_request` trigger with base-pinned validator checkout.** `.github/workflows/pr-title.yml` triggers only on `pull_request` (`types: [opened, edited, synchronize, reopened]`) with no `pull_request_target` trigger and no `zizmor: ignore` comment. It keeps read-only `permissions: { contents: read }`, pins `actions/checkout` to `ref: ${{ github.event.pull_request.base.sha }}` with `persist-credentials: false`, `sparse-checkout: scripts/check-pr-title.sh`, and `sparse-checkout-cone-mode: false`, and passes `github.event.pull_request.title` only through `env.PR_TITLE` to `bash scripts/check-pr-title.sh`. Pinning `base.sha` ensures zero PR code enters the runner, while reusing `scripts/check-pr-title.sh` keeps one validator across `pr-title.yml`, `telar-pin.yml`, and `tests/check-pr-title.test.ts` ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
- **`ci-lint.sh`-compliant PR-scoped concurrency.** `concurrency.group` uses `ci-${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.sha || github.event.pull_request.number }}` with `cancel-in-progress: true`, satisfying pinned telar's `scripts/ci-lint.sh` concurrency check while still keying PR runs by PR number so fork PRs with identical branch names never cancel each other.
- **Updated rollout prerequisites.** No GitHub Actions event policy is needed. After this change merges to `main`, the chief of staff re-enables `.github/workflows/pr-title.yml` and verifies a guild PR gets a passing `pr-title` check. Do not create a `main` repository ruleset requiring `pr-title` until bot release PRs report Commit Status `pr-title` (tracked in `c-001021`).

## Why

GitHub's default policy blocks `pull_request_target` workflows on public repositories unless an explicit repository Actions event policy is created, causing `pr-title` to fail at startup. Under `pull_request`, no Actions event policy is required, `zizmor` needs no trigger suppression, and pinning `actions/checkout` to `github.event.pull_request.base.sha` with a sparse checkout of `scripts/check-pr-title.sh` keeps PR code out of the runner while validating the event's title via `env.PR_TITLE`.

## Consequences

- `.github/workflows/pr-title.yml` runs on contributor PRs without a repository Actions event policy or `zizmor` ignore comments.
- No PR code is checked out or executed during `pr-title`; only `scripts/check-pr-title.sh` from `github.event.pull_request.base.sha` runs.
- Re-enabling the disabled workflow happens after this change merges to `main`, and the `main` repository ruleset requiring `pr-title` remains deferred until bot release PRs report Commit Status `pr-title`.
- [ADR 0111](0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md) is amended.

## Status

Accepted
