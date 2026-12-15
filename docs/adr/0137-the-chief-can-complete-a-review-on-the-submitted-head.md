# The chief can complete a review on the submitted head

2026-12-15 · Amends [ADR 0077](0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md).

## Context

A design can describe a small correction within an existing boundary. Its submitted commit can also include an unmerged predecessor that introduced the boundary. The reviewer has read the combined change, but a full review still needs the architect and verifier. Rebuilding the same commit would leave the design classification unchanged.

## Decision

Keep the ordinary review routes. A project that opted into full readings can extend a full-scope round of a `same-shape` design after the reviewer returns `Ready`. The chief of staff records the reason with `CompleteReview`. The outcome opens just the architect and verifier readings on its current head and round. An open escalation, an interrupted round or a pending or negative verdict prevents this action.

The outcome records the fact that extended the review. Existing outcomes start with `reviewExtended` set to `none`. The action can run once per outcome. It preserves the original design, prior verdict and correction budget. It creates no pre-build proof. The lead can accept only after all current readings return `Ready`. If a reader objects, the normal correction rules apply, including the requested scope on a new head.

## Evidence

Stories 15 and 21 cover the opt-in, role, timing, duplicate request, acceptance and a full review after correction.

## Status

Accepted
