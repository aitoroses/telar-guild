# guild PR titles follow conventional commits as a required check

2026-12-09 · outcome c-001009 (design f-036832, consult c-001019 / f-037189); amends [ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md) and builds on [telar ADR 0064](https://github.com/aitoroses/telar/blob/main/docs/adr/0064-one-reusable-release-workflow-merges-release-and-workflow-prs-with-github-token.md).

Squash-merged pull requests whose titles lack a Conventional Commits prefix are silently ignored by `release-please`, leaving shipped changes out of releases. guild enforces Conventional Commits 1.0.0 PR titles in CI as a required check on `main` without breaking `GITHUB_TOKEN`-driven bot PRs:

- **Title rule and trusted validator.** `scripts/check-pr-title.sh` (pure bash, zero Node imports) validates `$1` or `$PR_TITLE` against Conventional Commits 1.0.0 (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`, optional lowercase scope, optional `!`, `: `, and a non-empty subject with no control characters) and exits 1 with the rejected title, allowed types, and examples on failure. `.github/workflows/pr-title.yml` runs job `pr-title` on `pull_request_target` (`opened`, `edited`, `synchronize`, `reopened`) with `permissions: { contents: read }`, sparse-checking out only `scripts/check-pr-title.sh` from the trusted base revision, passing `github.event.pull_request.title` via `env`, and keying `concurrency.group` by `github.event.pull_request.number` so fork PRs with identical branch names never cancel each other.
- **Bot PR reporting path.** Workflows use only `GITHUB_TOKEN` ([ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md)). PRs opened with `GITHUB_TOKEN` never trigger `pull_request` or `pull_request_target` workflows, and GitHub Rulesets do not count `workflow_dispatch` check runs toward required status checks ([telar ADR 0064](https://github.com/aitoroses/telar/blob/main/docs/adr/0064-one-reusable-release-workflow-merges-release-and-workflow-prs-with-github-token.md)). `.github/workflows/telar-pin.yml` (with job-level `statuses: write`) therefore validates its pin PR title with `scripts/check-pr-title.sh` before committing and pushing, and posts Commit Status `context: "pr-title"` on the pushed head SHA before calling `gh pr create` so a transient status-post failure exits before opening a PR and retries cleanly on the next run. Release PRs opened by `release.yml` through telar's shared `release-pr.yml` require the same `pr-title` Commit Status reporting in `release-pr.yml` before merging.
- **Rollout prerequisites.** Merge this change and exercise `pr-title` live on pull requests, and land and pin the telar `release-pr.yml` update that posts Commit Status `pr-title` on guild release PRs, before creating the `main` repository ruleset requiring `{ "context": "pr-title" }`. Omit `integration_id` in the ruleset so both CheckRuns from `.github/workflows/pr-title.yml` and Commit Statuses from bot PR workflows satisfy `pr-title`.

## Why

Running `pr-title` on `pull_request_target` with read-only permissions and a base-only sparse checkout ensures a candidate PR cannot bypass the merge gate by editing the workflow or validator script, while never executing PR code or expanding token permissions. Posting Commit Status `pr-title` from bot workflows before opening the PR keeps automated pin bumps and releases working under `GITHUB_TOKEN` alone without stranding PRs on transient API errors.

## Consequences

- Every contributor PR targeting `main` must carry a Conventional Commits 1.0.0 title; editing the title re-runs `pr-title` in seconds without re-running `ci.yml`.
- `.github/workflows/telar-pin.yml` validates its title and reports Commit Status `pr-title` before opening `auto/telar-pin/*` PRs.
- The `main` repository ruleset requiring `pr-title` (with no `integration_id`) is enabled only after `pr-title` runs live on PRs and telar's `release-pr.yml` reports Commit Status `pr-title` on guild release PRs.
- [ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md) is amended.

## Status

Accepted
