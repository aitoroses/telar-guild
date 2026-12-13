# An outcome waits for a published release containing its merge commit

2026-12-09 · Amends [ADR 0086](0086-an-outcome-waits-for-green-ci-on-its-merge-commit.md) and [ADR 0079](0079-an-outcome-on-a-repo-with-no-measure-closes-by-itself-at-released.md).

An outcome counts as released only when a published release of its repository contains its merge commit, not merely when CI turns green on the default branch:

- **Dedicated `release-waiting` system state.** The direct `main-checking -> released` transition is split into `main-checking --(main-green)--> release-waiting --(released)--> released`. `release-waiting` is a system state (`OUTCOME_TURNS["release-waiting"] = "system"`), so it owes the lead nothing, keeps optional `LeadEscalation` available, avoids polling GitHub's Releases API before main CI is green, and adds zero new outcome data fields (zero upcaster churn).
- **Observed check `release.published`.** The `released` step requires `release.published` (`guild/observe/github-release-contains/1`), which resolves the merged pull request via `GET /repos/{owner}/{name}/commits/{head}/pulls` (matching `head`, `base` when set, non-null `merged_at`, and 40-hex `merge_commit_sha`), reads the repository's latest published release via `GET /repos/{owner}/{name}/releases/latest` (which excludes drafts and prereleases and returns 404 when no published release exists), and checks ancestry via `GET /repos/{owner}/{name}/compare/{mergeCommitSha}...{latest.tag_name}`. Because outcomes merge to the default branch and releases are cut from it, checking the latest published release is complete for default-branch releases in two requests per poll with no pagination cap or timestamp-ordering assumption.
- **Containment and visible waiting reason.** When `/compare` returns `"identical"` or `"ahead"`, the observer returns `{ ok: true }` with the release tag and merge commit refs so the outcome moves to `released` with no agent turn. When no published latest release exists (404 or non-published response from `/releases/latest`) or `/compare` against the latest published release does not report `"identical"` or `"ahead"`, it returns `{ ok: null, unobservable: ... }` naming the merge commit, repo, and what was checked (missing latest release, latest release tag and compare status, or missing merged PR), leaving the outcome waiting in `release-waiting` with that reason shown.
- **Shared GitHub HTTP helper.** `modules/world/observers/github-http.ts` extracts the shared QuickJS-pure GitHub fetcher, JSON parser, pagination helper, and pull-target resolver from `github-pr-prod-size.ts` so both guild GitHub observers share one implementation ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)) using existing `roster.grants.guild` `GET` access with `env:GH_TOKEN`, `env:GITHUB_TOKEN`, and unauthenticated fallback.
- **Opt-out and exemptions.** `RepoDraft.releases?: boolean` defaults to `true` for GitHub repos, activating the release gate without editing team configurations. Non-GitHub remotes and GitHub repos setting `releases: false` enter `releaseNotApplicableRepos` and pass straight through `release-waiting` to `released`. `AlreadyMet` outcomes have no new merge commit and keep moving directly from `accepted` to `released`.

## Why

Previously, green CI on `main` moved an outcome directly to `released`, and on a repo with `seenBy == "none"` and no `measureCommand` it auto-closed immediately ([ADR 0079](0079-an-outcome-on-a-repo-with-no-measure-closes-by-itself-at-released.md)). Merges that never shipped in a published release (for example when a release PR stalled or a release workflow broke) still showed as released and closed. Separating `main-checking` from `release-waiting` and gating `released` on `release.published` ensures an outcome closes as released only after its merge commit is actually contained in a published release tag.

## Consequences

- Merging a pull request and turning main CI green moves the outcome to `release-waiting`, not `released`; auto-close and `seen-checking` run only after `release.published` succeeds.
- An outcome whose merge commit never reaches a published release stays in `release-waiting` with the observer's unobservable reason visible, and the lead can still escalate with `LeadEscalation`.
- GitHub repos that deploy directly from the default branch without GitHub Releases opt out by setting `releases: false` on the repo.
- [ADR 0086](0086-an-outcome-waits-for-green-ci-on-its-merge-commit.md) and [ADR 0079](0079-an-outcome-on-a-repo-with-no-measure-closes-by-itself-at-released.md) are amended.

## Amended

Successor: [ADR 0113](0113-github-observers-use-host-token-and-surface-gate-errors.md)

Successor: [ADR 0127](0127-an-outcome-that-ships-no-code-closes-without-a-release.md)

An outcome whose result has no production lines, recorded and confirmed by `result.prod-size` at 0 lines, moves from `main-checking` straight to `released` without waiting for a release.

## Status

Amended
