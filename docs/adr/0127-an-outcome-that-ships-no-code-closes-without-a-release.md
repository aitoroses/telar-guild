# An outcome that ships no code closes without a release

2026-12-13 · outcome c-000554 · Amends [ADR 0111](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md) · Refs [telar#544](https://github.com/aitoroses/telar/issues/544).

[ADR 0111](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md) moved every merged outcome from `main-checking` to `release-waiting` on green CI on its merge commit, to wait for `release.published`. release-please cuts no release for a commit that changes only documentation, tests or other files it does not ship, so such an outcome waited in `release-waiting` forever, until the lead answered `Stop` and the chief of staff ended it by hand.

- **No code means zero production lines, twice.** An outcome ships no code when the builder's recorded `prodChangedLines` is 0 and, on a GitHub repo, the observed check `result.prod-size` passes at `maxLines: 0`. That check is the size gate's own: it reads GitHub's real diff of the pull request, merged pull requests included, with the shared production-lines classifier, so docs, Markdown, tests, scenarios, lockfiles and `linguist-generated` files count 0.
- **`main-checking` splits by production lines once merge-commit CI is green, or not required.** This holds for every repo, GitHub or not.
  - `main-green`: `prodChangedLines` above 0 moves to `release-waiting`, exactly as before, with no new observation.
  - `main-green-no-code`: on a GitHub repo, `prodChangedLines` 0 and `result.prod-size` passing at 0 lines moves straight to `released`.
  - `main-green-no-code-na`: on a non-GitHub repo, which has no pull request to observe, `prodChangedLines` 0 alone moves straight to `released`. The step exists only when a non-GitHub repo is configured.
  - `main-green-code-observed`: `prodChangedLines` 0 that GitHub contradicts, because `result.prod-size` fails or the observer errors, moves to `release-waiting`. A wrong zero claim or a failed observation never skips a release.
- **Nothing else changes.** No new state, data field, check id or gate: `result.prod-size` is already a grandfathered gate, and its need sits at the top level of its step, never in `anyOf`, like the size gate's `fits` and `too-big`. From `released` the existing close path runs: auto-close when `seenBy` is `none` and no measure is configured, otherwise `EndAtReleased`, `seen-checking` and `Close`. Red merge-commit CI still moves to `main-failed`. An outcome already waiting in `release-waiting` stays there.

## Why

The rule comes from facts the guild already records, not from commit message prefixes. `changeKind` and `outcomeTier` do not separate docs from code: a `move` has production lines, and an `AlreadyMet` result never reaches `main-checking`. Gating on the recorded number first keeps every outcome with code, and every scenario that drives one, on the old path with no new GitHub call.

## Consequences

- A docs-only or tests-only outcome closes once it is merged and its merge-commit CI is green, with no stuck `release-waiting` notice and no manual `Stop` or `EndEscalation`.
- The production-lines classifier counts every Markdown file as 0, including skills guild ships, such as `skills/guild/SKILL.md`. An outcome that changes only those closes at green merge-commit CI without waiting for the release that carries them. A later release still ships them.
- [ADR 0111](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md) is amended.

## Status

Accepted
