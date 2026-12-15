# Return a rejected design to its architect on the same outcome

2026-12-15 · Amends [ADR 0091](0091-reading-and-merge-reopens-have-their-own-bounds.md) and [ADR 0131](0131-a-withdrawn-part-counts-only-through-a-recorded-closed-replacement.md).

## Context

A reading can expose an incorrect premise in the approved design. Sending another patch request to the builder leaves that premise in place. Withdrawing the outcome and ordering a successor gives each attempt a separate budget and obscures how many reviews the delivery has consumed.

## Decision

After all current readings end with at least one rejection, the lead can answer `ReopenDesign` on an uninterrupted round. The architect receives the findings on the existing outcome. The lead must accept the revised design before work resumes. This path shares the reading reopen bound with `Reopen`. At the limit the lead uses `LoopEscalation`.

A project with full readings requires fresh proof and a full first review of the revised result even if the architect labels it same-shape. Reviewer-only projects keep their configured policy. Ordinary scoped rechecks remain available after that review.

The chief sees cumulative review counts at escalation. The `delivery-reviews` view follows explicit part replacements in the same project. Each attempt and round contributes once regardless of reader count. A round can be both interrupted and rejected. The view cannot infer relationships between unrelated orders. The bound belongs to the outcome, so the chief must check the delivery history before ordering a replacement.

## Evidence

Stories 21 and 23 exercise the proof, review, shared bound, escalation and replacement history. Projection tests cover duplicate links, sibling parts, cross-project links and outcomes without readings.

## Status

Accepted
