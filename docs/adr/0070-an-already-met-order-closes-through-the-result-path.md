# An already-met order closes through the result path

Architect, 2026-11-30, from the S4 acceptance run's incident 5 (an outcome reopened into `building` after its reviewer proved the order already met on main, and the builder owed only a built result).

1. **`outcome-build-result` is a union of `Built` and `AlreadyMet`.** `AlreadyMet` carries `repo`, the `head` where the order is already met, and `metBy`, a typed ref to the commit or pull request that met it. It records `changedLines` 0 and `metBy` on the outcome. (Superseded: `changedLines` is retired, and `AlreadyMet` now records `prodChangedLines` and `totalChangedLines` as 0, per [ADR 0080](0080-pr-size-counts-production-lines.md).)
2. **It takes the usual result path.** The proof must be written, the head is sized, readings verify it, and the lead accepts or reopens. Merge, seen and close then run on that head as on any result. (Amended: an accepted `AlreadyMet` result skips the merge and goes to released, per [ADR 0097](0097-an-already-met-result-skips-the-merge-path.md).)
3. **No escape and no drop.** The builder gets no new way out of `building`, and the outcome gets no drop step. Either would be a second way to close an outcome ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).

## Consequences

- A builder never pushes code to pay a result debt for an order that is already met.
- `metBy` keeps its value if a later round answers `Built`, because a protocol step cannot clear a field. The round's `head` is what readers verify.

## Status

Amended

## Amended

Successor: [ADR 0097](0097-an-already-met-result-skips-the-merge-path.md).

An accepted `AlreadyMet` result leaves the merge path and goes to released, because its head is already on the default branch.
