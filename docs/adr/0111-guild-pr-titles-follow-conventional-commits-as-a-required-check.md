# guild PR titles follow conventional commits as a required check

2026-12-09 · outcome c-001009 (design f-036832, consult c-001019 / f-037189); amends [ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md) and builds on [telar ADR 0064](https://github.com/aitoroses/telar/blob/main/docs/adr/0064-one-reusable-release-workflow-merges-release-and-workflow-prs-with-github-token.md).

Squash-merged pull requests whose titles lack a Conventional Commits prefix are silently ignored by `release-please`, leaving shipped changes out of releases. guild enforces Conventional Commits 1.0.0 PR titles in CI as a required check on `main` without breaking `GITHUB_TOKEN`-driven bot PRs:

- **Title rule and trusted validator.** `scripts/check-pr-title.sh` (pure bash, zero Node imports) validates `$1` or `$PR_TITLE` against Conventional Commits 1.0.0 (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`, optional lowercase scope, optional `!`, `: `, and a non-empty subject with no control characters) and exits 1 with the rejected title, allowed types, and examples on failure. `.github/workflows/pr-title.yml` runs job `pr-title` on `pull_request_target` (`opened`, `edited`, `synchronize`, `reopened`) with `permissions: { contents: read }`, sparse-checking out only `scripts/check-pr-title.sh` from the trusted base revision, passing `github.event.pull_request.title` via `env`, and keying `concurrency.group` by `github.event.pull_request.number` so fork PRs with identical branch names never cancel each other.
- **Bot PR reporting path.** Workflows use only `GITHUB_TOKEN` ([ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md)). PRs opened with `GITHUB_TOKEN` never trigger `pull_request` or `pull_request_target` workflows, and GitHub Rulesets do not count `workflow_dispatch` check runs toward required status checks ([telar ADR 0064](https://github.com/aitoroses/telar/blob/main/docs/adr/0064-one-reusable-release-workflow-merges-release-and-workflow-prs-with-github-token.md)). `.github/workflows/telar-pin.yml` (with job-level `statuses: write`) therefore validates its pin PR title with `scripts/check-pr-title.sh` before committing and pushing, and posts Commit Status `context: "pr-title"` on the pushed head SHA before calling `gh pr create` so a transient status-post failure exits before opening a PR and retries cleanly on the next run. Release PRs opened by `release.yml` through telar's shared `release-pr.yml` require the same `pr-title` Commit Status reporting in `release-pr.yml` before merging.
- **Rollout prerequisites and verification.** On public repositories without an applicable Actions event policy, GitHub blocks `pull_request_target` by default ([GitHub default policy for `pull_request_target`](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target#default-policy-for-pull_request_target), enforced from 2026-12-02). Do not enable the `main` ruleset until all steps below are verified in order:
  1. **Merge this change to `main`** so `.github/workflows/pr-title.yml` and `scripts/check-pr-title.sh` exist on the trusted base branch (`pull_request_target` loads from the base branch).
  2. **Create a narrowly scoped Actions event policy** in **Settings -> Actions -> Policies** (or `repos/{owner}/{repo}/actions/policies`) permitting `pull_request_target` only for `.github/workflows/pr-title.yml`, never repository-wide. Verify with `gh api repos/{owner}/{repo}/actions/policies` that `total_count >= 1` and the policy targets only `.github/workflows/pr-title.yml`.
  3. **Verify `pr-title` live on a real contributor PR** targeting `main`: confirm `gh pr checks <pr>` shows the `pr-title` check run executing and passing on a conventional commit title (and failing when edited to a title without a valid type prefix).
  4. **Land and pin bot release-PR reporting** by merging and pinning the telar `release-pr.yml` update that posts Commit Status `pr-title` on guild release PRs.
  5. **Enable the `main` repository ruleset** requiring `{ "context": "pr-title" }` with `integration_id` omitted (so both CheckRuns from `.github/workflows/pr-title.yml` and Commit Statuses from bot PR workflows satisfy `pr-title`), then verify a non-conventional test PR is blocked from merging and close it.

## Why

Running `pr-title` on `pull_request_target` with read-only permissions and a base-only sparse checkout ensures a candidate PR cannot bypass the merge gate by editing the workflow or validator script, while never executing PR code or expanding token permissions. Posting Commit Status `pr-title` from bot workflows before opening the PR keeps automated pin bumps and releases working under `GITHUB_TOKEN` alone without stranding PRs on transient API errors.

## Consequences

- Every contributor PR targeting `main` must carry a Conventional Commits 1.0.0 title; editing the title re-runs `pr-title` in seconds without re-running `ci.yml`.
- `.github/workflows/telar-pin.yml` validates its title and reports Commit Status `pr-title` before opening `auto/telar-pin/*` PRs.
- The `main` repository ruleset requiring `pr-title` (with no `integration_id`) is enabled only after a narrowly scoped Actions event policy permits `pull_request_target` for `.github/workflows/pr-title.yml`, `pr-title` is verified running on a real contributor PR, and telar's `release-pr.yml` reports Commit Status `pr-title` on guild release PRs.
- [ADR 0099](0099-guild-releases-through-telars-shared-release-workflow.md) is amended.

## Status

Amended

## Amended

Successor: [ADR 0112](0112-pr-title-runs-on-pull-request-as-a-convention-check.md)

`.github/workflows/pr-title.yml` runs on `pull_request` as a convention check at the same trust level as the rest of guild's CI: GitHub runs the workflow file from the PR merge commit (so workflow edits appear in the PR diff for review), while `actions/checkout` pins `scripts/check-pr-title.sh` to `github.event.pull_request.base.sha` so a PR cannot silently loosen the validation rule by editing the script. The Actions event policy prerequisite is dropped; the bot release-PR Commit Status prerequisite before creating any `main` ruleset remains.
