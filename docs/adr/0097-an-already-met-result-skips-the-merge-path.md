# An already-met result skips the merge path

2026-12-07 · outcome c-000511 (design f-018467, go f-018507), from outcome c-000502, which waited in `merge-requested` with nothing to merge.

A builder answers `AlreadyMet` when the order is already met at a head on the default branch. That result was read and accepted like a `Built` one, and then took the same merge path: the lead owed a `Merge` with no pull request, `github.merged` could never pass, and `main-checking` waited for CI on a merge commit that does not exist.

- **The outcome records which kind of result it holds.** The `result` step sets the engine field `resultKind` to `built`, and the `already-met` step sets it to `already-met`. A `Reopen` after `AlreadyMet` that ends in `Built` sets it back to `built`.
- **Accept lands in a new state, `accepted`.** `Accept` from `reading` and `AcceptWithWaiver` from `escalated` move the outcome to `accepted` with their needs and effects unchanged.
- **Two automatic steps leave `accepted`, guarded by `resultKind`.** A `built` result moves to `merging`, and an `already-met` result moves to `released`. Exactly one guard holds, and no seat owes an answer in `accepted`.
- **The readers guard the default branch.** An `AlreadyMet` head must be a commit already on the repo's default branch, and a head that is not is answered `Built` with a pull request. Each reading carries the outcome's `resultKind`, and on an `already-met` reading the reviewer and the architect check that the head is an ancestor of `origin/<defaultBranch>` and answer `Reopen` when it is not. A waiver on an `AlreadyMet` round never waives that check. A typed check in telar that a head is on the default branch is a follow-up outside this decision.
- **From `released`, an already-met outcome closes like any other.** It is seen, judged or ended at released, then closed, as the project and its repo configure.

## Why

An `AlreadyMet` head is already on the default branch, so every merge-path wait checks something that cannot happen. The outcome stayed open until the lead resolved it by hand.

Making `github.merged` pass for a head already on the default branch was rejected. It removes one of the three waits: the lead would still owe a `Merge` with nothing to merge, and `main-checking` would still wait for CI on a merge commit. It also infers the result's kind from a check instead of stating it as data.

Accept needs one state of its own because telar allows one step per answer variant from a state, so `Accept` cannot fork by itself.

## Consequences

- An already-met outcome closes with no pull request, no `Merge`, no `github.merged` and no main CI, and it is still read and accepted first.
- A `Built` result takes every gate it took before: `ci.green` on the head, an approved reading, merge authorization, `github.merged` and CI on the merge commit.
- Until telar has a typed default-branch check, only the readers stop an `AlreadyMet` head that is not on the default branch from being released.
- The `reopen-rate` measure counts exits from `reading` to `accepted` as accepted, beside the `merging` exits already on the trail.
- Outcomes already waiting in `merge-requested` keep their opening spec ([telar ADR 0008](https://github.com/aitoroses/telar/blob/main/docs/adr/0008-a-version-is-a-content-hash-and-open-cases-end-on-theirs.md)), and the lead resolves them by hand.

## Status

Accepted
