# The lead stops an outcome that cannot finish building

2026-12-06 · The User's order to make telar production ready, from guild outcome 8's live proof and G-2, which could only end through a false result. Amends [ADR 0089](0089-the-lead-sends-a-proof-that-misreads-the-order-back-to-the-verifier.md).

While an outcome is `building`, the lead can stop it and hand the call to the chief of staff:

- **One lead answer.** `Stop` carries a `question`: why the work cannot finish and what is lost. The `stop-building` step moves the outcome from `building` to `escalated` with `escalatedFrom: "building"`, and opens the chief of staff's escalation conversation with that question. It needs no open escalation. The step is optional, so `Stop` is never owed.
- **The chief of staff decides.** The lead alone never ends the outcome. The chief of staff or the User answers the escalated outcome with one of three existing resolutions:
  - `EndEscalation` closes it as `escalation-closed` with its reason.
  - `GrantExtraReopen` returns it to `building`, once per outcome. It now accepts an escalation from `building`, and so also resumes the build after a reprove loop escalation.
  - `GrantExtraDesignReopen` returns it to `designing`, once per outcome.
- **No result.** A stopped outcome records no `head`, no result sizing and no reading.

## Why

On 2026-12-06 two outcomes could not finish building: their builder's workspace or premise was gone. The only exit from `building` was a result, so each ended through a detour. The builder delivered a result that was not built, readers read it, the lead reopened it, the builder returned the same result, and the lead raised `LoopEscalation`. That spent a sizing, readings and a reopen on work that did not exist, and it put a false `Built` on the trail. `Stop` ends the same outcome with one lead answer and one chief answer. Reusing the existing resolutions avoids a new escalation variant, and the one-shot guards still bound every return to `building` or `designing`.

## Consequences

- `GrantExtraReopen` from `building` records the grant's findings, but keeps the reading scope and ignores its `recheck`. The resumed build has delivered no result yet, so its first result gets every reading the outcome requires. telar allows one step per answer variant in a state, so the grant first moves the outcome to `reopen-granted` and keeps the `recheck` in `grantedRecheck`. One step then resumes the build. The other applies `grantedRecheck` as the reading scope for every origin that already has a result.
- `stop-building` is an optional step, so the lead never owes, waits on or is woken for `Stop` while the builder works. This relies on telar 0.23.0, the first release whose optional steps open no debt.
- `proving` has the same gap and keeps it: resuming `proving` would need its own grant.

## Status

Amended

## Amended

Successor: [ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md).

Every lead step from a state another seat or the host moves is optional, and `guildInstallation` refuses one that is not, so `Stop` is no longer the only such step kept optional by hand.
