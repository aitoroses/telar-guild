# An interrupted reading cannot approve a rejected round

2026-12-15 · Extends [ADR 0082](0082-later-readings-converge-on-prior-findings.md) and keeps the [reopen bounds](0091-reading-and-merge-reopens-have-their-own-bounds.md).

## Context

A reader can stop before submitting a verdict. A sibling may already have rejected the same result. Waiting for all readings then blocks correction as well as acceptance. Closing a conversation about the interruption leaves the reading open.

## Decision

After confirming that the reader stopped without a verdict, the chief of staff may answer `RecordInterruption` on the outcome in `reading`. The answer names the reader, the reviewed head and the evidence in `reason`. The protocol requires a closed `reopen` reading in the current round and no open escalation. Determining that the reader stopped is a responsibility of the chief. Neither elapsed time nor an informal comment establishes a verdict.

The outcome records its own round and the supplied head and reader. Only an outstanding reading matching all three can end as `interrupted`. A mismatched report leaves the reading open. No step writes a finding on the reader's behalf. Completed readings keep their verdicts. A consultation remains open until its normal resolution.

After all readings end, the lead can return the recorded findings to the builder or escalate at the usual bound. An interrupted round cannot be accepted, even with a waiver. A correction always receives full review, including after an extra reopen. Existing grants and bounds still apply. A team with no formal rejection must obtain its required readings.

## Evidence

Stories 15 and 21 exercise ordinary correction and escalation, a mismatched head, a prior round's objection, a missing verdict, a refused waiver and a fresh full review.

An existing outcome starts with `interruptedRound` set to `none`. The outcome can upgrade before its open readings because its guards use this marker. Requiring an old child to support the new terminal state before upgrading the parent would prevent both from moving. A migration from v0.65.2 preserved the pending reading and both completed verdicts, then replayed the correction and three new readings.

## Status

Accepted
