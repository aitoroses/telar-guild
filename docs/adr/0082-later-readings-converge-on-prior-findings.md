# Later readings converge on prior findings

2026-12-04 · User decision (2026-12-04, the approved First-Pass Quality and Low-Cost Wave).

On 2026-12-04 the User approved the First-Pass Quality and Low-Cost Wave, which asks that reopen rounds converge instead of starting a fresh review:

- **Reopens record their findings.** Every step that reopens an outcome into `building` (`reopen`, `reopen-merging`, `reopen-ci-failed` and `grant-extra-reopen`) sets the outcome's `priorFindings` to the findings of that answer. The first round has `priorFindings: []`.
- **Readings carry them.** Each result reading carries the outcome's `priorFindings`, `invariants`, `outOfScope` and `proofChecks`.
- **The reviewer answers each one.** The reviewer's `break-reading` requires `priorResolutions`, one entry per prior finding with its `title`, a `status` of `"fixed"` or `"still-open"`, and a `note`. It is `[]` on the first round. telar 0.15.0 checks a step against case data, not the pending answer, so the reading cannot refuse the answer itself. Instead the verdict waits in `resolving-ready` or `resolving-reopen` until the `guild.prior-resolutions-cover` check confirms one resolution per prior finding, matched by title. A `Ready` settles only through `guild.prior-resolutions-fixed`, which also needs every resolution to be `"fixed"`, so a reviewer cannot pass a reading while marking a prior blocker still open. A verdict that misses one, or a `Ready` that leaves one still open, returns the reading to the reviewer, at most 3 times.
- **Blockers are real.** On the first round the reviewer reopens only on real blockers: a miss on `doneWhen` or an invariant, a correctness, security or contract defect, or a failing required check. On later rounds it reopens only on still-open findings or defects the fix introduced, with no new findings on unchanged code. The blanket rule that made duplicate fact homes a blocker is gone.

- **An exhausted reading goes to the lead.** The `unresolved-verdicts` bound's `onLimit` is the lead. Once the reviewer has returned 3 unresolved verdicts, the `guild.unresolved-verdicts-exhausted` check holds and the lead answers `reading-abandon` with a `reason`. The reading moves to `abandoned`, a final state, and records `abandonedReason`. An abandoned reading has ended, so the lead can `Reopen`, `LoopEscalation` or `LeadEscalation` the outcome. It is not a `Ready` reading, so `Accept` stays refused and `AcceptWithWaiver` after an escalation is the only way to merge that round. telar 0.15.0 records no `bound-limit-reached` for an automatic step, so `boundReached` never holds here and the reading counts its unresolved verdicts in `unresolvedVerdicts` instead.

## Why

Each reopen round reviewed the whole change again, so new notes on unchanged code kept rounds open and spent the reopen bound on polish. Carrying the prior findings lets each round answer what it was reopened for.

## Consequences

- Runnable reproductions per finding stay out of scope. See **Reproduction** in [GLOSSARY.md](../../GLOSSARY.md#work).
- Shape and proof readings do not answer `priorResolutions`.

## Status

Accepted
