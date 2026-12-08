# A refused merge leaves merge-requested through a reopen

2026-12-06 · outcome c-000444 (design f-015822, go f-015900), from the guild process findings of the 2026-12-06 run. Amends [ADR 0091](0091-reading-and-merge-reopens-have-their-own-bounds.md).

An outcome moves from `merging` to `merge-requested` when the lead answers `Merge`. Its only exit was `github.merged` for the reviewed head. When GitHub refused the merge, nothing could move the outcome on:

- **The lead's `Reopen` from `merge-requested` moves it back to `building`.** The lead names the refusal as a finding and sets `recheck` to `"reviewer"`, so the builder rebases and pushes a new head, as from `merging`.
- **The reopen needs `github.merged` observed false for the reviewed head.** A head GitHub reports merged is never reopened, and a `github.merged` true still moves the outcome to `main-checking`.
- **It counts against the merge reopen bound.** `merging`, `ci-failed`, `merge-requested` and `main-failed` share that bound. Past it the lead answers `LoopEscalation`, and the chief of staff's `GrantExtraReopen` accepts `merge-requested` as its origin and stays one-shot.
- **The lead answers `Merge` only after the merge command succeeded.** A merge GitHub refuses at once is a `Reopen` from `merging`.

## Why

On outcome c-000403 the lead answered `Merge` while `gh pr merge` failed, because the pull request conflicted with the default branch. The outcome stayed in `merge-requested` with no `Reopen`, `GrantExtraReopen` did not accept that origin, and its `LeadEscalation` could not end it. The lead landed the head through a merge commit resolved by hand, and no reader read the resolution.

A `LeadEscalation` alone was rejected: it costs a chief-of-staff turn for every refused merge, and the rebase is the builder's work, as it is from `merging`.

## Consequences

- A refused merge costs one builder round and one reading, not a hand-made merge commit.
- The merge guide stops most refused merges before `Merge` is recorded.
- The existing `LeadEscalation` from `merge-requested` stays.

## Status

Amended

## Amended

Successor: [ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md).

`merge-requested` is declared the lead's turn because its `Reopen` moves the outcome, so its debt stays owed. The `LeadEscalation` from `main-checking` and `seen-checking` is optional.
