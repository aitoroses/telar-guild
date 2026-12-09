# A builder that waits on another case answers Await

2026-12-07 · outcome c-000533 (design f-019367, go f-019384), from outcome c-000513, whose builder waited on c-000510 with a private poll that never woke it.

A builder that decided to wait for another case to land ended its turn on a background poll of the default branch. The awaited case merged, the poll never woke the builder, and it sat idle until a person woke it by hand. Nothing on the trail said the builder was waiting, so the host had nothing to wake it for.

- **The wait is a result variant, `Await`.** From `building`, the builder answers `Await` with `cases`, the case ids it waits on, a `reason`, and its `decisions`. The outcome records `awaits` and `awaitReason` and moves to a new state, `awaiting`, where the builder owes nothing. The `await` step is bounded at 10 per outcome.
- **telar's `casesEnded` need wakes the build.** The `awaited` step leaves `awaiting` for `building` once every case in `awaits` has reached a final state, and clears `awaits`. telar re-evaluates every case that names an ended case, so the step is taken on the same pass as the fact that ends the awaited case. The builder owes its result again, and the host's normal nudge wakes it. This is the edge a split part already leaves `ordered` on.
- **The lead's `Stop` leaves `awaiting`.** telar does not check that an awaited id exists or can end, so `stop-awaiting` escalates from `awaiting` with the same effects as `stop-building`: `escalatedFrom` is `building`, and `awaits` is cleared, so `GrantExtraReopen` resumes the build with no stale wait and `EndEscalation` ends it.
- **A private poll is not a wait.** The builder's role guide and the guild skill name `Await` as the way to wait on another case.

## Why

An `Ask` to the architect or the lead only moves the wait to another seat that nothing wakes either, and spends a consult on a question nobody has to answer. Reusing `after` was rejected: it is the split ordering set by the parent before design, and mixing it with a wait during the build would keep stale refs across rounds. A separate field, cleared on wake, keeps each meaning in one place.

The design needs no telar change.

## Consequences

- An outcome that never answers `Await` takes exactly the steps it took before.
- `awaits` is empty whenever the outcome is in `building`, so each `Await` records only its own cases.
- The wait resumes when the awaited case ends (`closed`, `abandoned` or `escalation-closed`), not when its pull request merges. Waits by other seats are not covered.
- Outcomes already open keep their opening spec version ([telar ADR 0008](https://github.com/aitoroses/telar/blob/main/docs/adr/0008-a-version-is-a-content-hash-and-open-cases-end-on-theirs.md)) and cannot answer `Await`.

## Status

Superseded

## Superseded

Successor: [ADR 0109](0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md).

Per-shape `Await` variants and `awaiting` states were deleted in favor of telar's generic `telar wait`.
