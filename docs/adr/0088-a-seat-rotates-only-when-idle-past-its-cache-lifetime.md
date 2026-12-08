# A seat rotates only when idle past its cache lifetime, and the runner never parks it

2026-12-06 · User decision (the production-ready design, F2 "Context and cache per role", guild outcome 8).

The bb runner had four reasons to drop a seat's thread on idle or by count: `rotateAfterTurns`, `rotateAfterUsd` and `rotateAfterCacheRead` rotated a thread after a cumulative count, and `parkIdleAfterMs` stopped an idle thread with `bb thread stop`. One rule replaces all four:

- **One idle rule.** An account in `accounts[]` may set `cacheTtlMs`, how long its provider keeps a prompt cache. On a wake of a routed seat, the runner reads the end of the seat's last turn (the newest `pollRecentTurns` `endedAt`) and the host clock of one `bb thread show`. When the last turn ended at least `cacheTtlMs` ago, the seat wakes on a fresh thread on the same account. Otherwise the wake resumes the thread.
- **What never rotates on idle.** A wake marked `continuing` resumes the same thread. A thread that `bb thread show` reports running a turn, or whose `show` fails, is told, not rotated. An account without `cacheTtlMs` never rotates a seat on idle, and an unrouted seat has no account, so it never does either.
- **No idle park.** The runner never stops a held seat's thread for being idle. Only `end` or a rotation stops a thread.
- **Other rotations stay.** Account failover, cooldown, a removed model or effort override, and a `bb thread tell` failover rotate as before, `continuing` or not, because the account can no longer serve the seat.
- **No shim.** `BbOptions` decodes with excess properties refused, so a configuration that still sets a deleted option fails admission.

## Why

The count triggers bounded nothing that matters: a long-lived role cold-resumed at full price after a count, and the builder re-read everything every reopen round. What a resume costs depends on whether the provider still holds the prompt cache, so the account's cache lifetime is the one bound. The idle park stopped a builder's thread 15 minutes after its turn and killed a background job the seat had started.

## Consequences

- `continuing` is read from the runner's wake input. telar sets it from the seat's told record since 0.20.0 ([telar#403](https://github.com/aitoroses/telar/pull/403)), so a seat that ended its last turn owing resumes its thread even past its cache lifetime (2026-12-06, guild pins telar 0.21.0).
- A team sets `cacheTtlMs` on each account whose seats should rotate, and drops `rotateAfterTurns`, `rotateAfterUsd`, `rotateAfterCacheRead` and `parkIdleAfterMs` from its seating when it installs this release.
- The holder no longer records `pollThreadTurns`, `pollThreadUsd`, `pollThreadCacheRead` or `parkedUpdatedAt`.

## Amended

Successor: [ADR 0104](0104-a-seat-keeps-one-thread.md).

An idle seat's thread is compacted in place instead of rotated, a removed model or effort override updates the thread in place, and a rotated thread keeps the seat's exact title. Only an account change moves a seat to a new thread.

## Status

Amended
