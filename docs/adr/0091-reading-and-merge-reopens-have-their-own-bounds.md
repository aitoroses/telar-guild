# Reading and merge reopens have their own bounds

2026-12-06 · The User's order to make telar production ready, from the guild process findings of the 2026-12-06 run. Amends [ADR 0077](0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md).

`maxReopenRounds` defaults to 2. A team or project may still set 1.

The setting sizes three bounds in `outcome`, and each is counted apart:

- **Design reopens:** the lead's `ReopenDesign` from `shaped`.
- **Reading reopens:** the lead's `Reopen` after the readings.
- **Merge reopens:** the lead's `Reopen` from `merging`, `ci-failed`, `merge-requested` or `main-failed`. These steps share one bound. `merge-requested` joined them in [ADR 0094](0094-a-refused-merge-leaves-merge-requested-through-a-reopen.md).

Past each bound the lead answers `LoopEscalation`, as before. The chief of staff's extra reopen stays one-shot and is shared by the reading and merge loops.

## Why

On the 2026-12-06 trail, the architect's seat saw 6 escalations on 4 outcomes:

- 4 were reading `LoopEscalation`s after exactly one reopen, while the readings still found real defects. A bound of 2 lets the lead answer `Reopen` instead.
- 1 was a merging `LoopEscalation` for a rebase after a merge conflict. The only reopen spent on that outcome was a reading one. A separate merge bound lets the lead answer `Reopen` instead.
- 1 was a `LeadEscalation` asking the User to approve spend. It stays, because it is a question for the User.

So the new rule avoids 5 of the 6. Readings still block, because `Accept` still needs `Ready` readings or a waiver granted on an escalation.

A docs-only fast path that skips a reading round was rejected. It adds a new variant and does not cover the 3 reopens that were not about docs, or the rebase.

## Consequences

- A second fix round no longer costs a lead turn and a chief-of-staff turn.
- A merge conflict or red CI after `Accept` no longer depends on how many reading reopens were spent.
- Scenarios whose config sets `maxReopenRounds: 1` still prove the bound-1 path.

## Status

Accepted
