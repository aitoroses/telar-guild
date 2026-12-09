# An outcome waits for green CI on its merge commit

2026-12-06 · User decision (2026-12-06, the production-ready design F1, outcome 9).

After `github.merged`, an outcome on a repo with CI waits for `ci.green` on its merge commit before it is released:

- **One check, two commits.** `ci.green` takes `at`: `"head"` reads the reviewed head before the merge, and `"merge-commit"` reads the merge commit of the merged pull request with that head. One helper builds both needs, so the merge gate and the release gate cannot drift apart.
- **The default-branch merge.** One head can merge into more than one branch. guild passes each repo's `defaultBranch` as `base` to the github-pull and github-checks observers, which telar 0.19.0 added ([telar#397](https://github.com/aitoroses/telar/pull/397)). Both read only pulls merged into the default branch, so CI on a release-branch merge never releases the outcome. A common base alone does not name one commit, because one head can merge into the default branch twice. Since telar 0.20.0 ([telar#401](https://github.com/aitoroses/telar/pull/401)) both observers page 100 pulls at a time and pick the same merge: one with a 40-hex merge commit, then the latest `merged_at`, then the larger number. So `github.merged` and the release gate name one merge commit (corrected 2026-12-06, guild pins telar 0.21.0).
- **main-checking.** `merged` now goes from `merge-requested` to `main-checking`. Green CI there moves the outcome to `released` by itself, so green costs no agent turn, and the released paths after it are unchanged. A repo in `ciNotApplicableRepos` passes `main-checking` in the same host pass.
- **main-failed.** Red CI on the merge commit moves the outcome to `main-failed`, where it cannot close. The lead answers `RetryCi` to rerun the failed runs on the merge commit, `Reopen` to send the builder back for a fix-forward pull request branched from the current default branch, or `LoopEscalation` once a bound is reached. Retries share the `ci-retries` bound with `ci-failed`, reopens share the `reopens` bound with reading, `merging` and `ci-failed`, and each extra grant stays one-shot.
- **One grant step.** telar allows one step per answer variant in a state, so `GrantExtraCiRetry` moves an escalated outcome to `ci-retry-granted`, which goes on to `merging` or `main-checking` from `escalatedFrom` with no agent turn.

## Why

Before this, an outcome could reach `released` and `closed` while CI on its merge commit was red, and nobody saw it. The merging outcome already owns its merge commit, so it is the one place that can wait for it. A standing watcher of each repo's default branch would be a second owner of the same commit.

## Consequences

- An outcome on a CI repo never closes while CI on its merge commit is red.
- `production.seen` still reads the reviewed head, not the merge commit.
- Outcomes already past `merged` on a live trail keep the spec version they started on.

## Status

Amended

## Amended

Successor: [ADR 0111](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md)

Green CI on the merge commit now moves the outcome from `main-checking` to `release-waiting` rather than directly to `released`, where it waits for `release.published` before reaching `released`.
