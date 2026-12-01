# A merge needs green CI and three readings on the same head

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 21.

On 2026-11-27 the User chose that an outcome merges only when CI is green and the three readings are ready, all on the same head. There is never an admin merge, and a rerun happens only on the current head. A gate that can be bypassed, or that judges an older head than the one merged, does not mean anything.

The merge action is programmable and its authorization is a class, so any seat may pay it: a lead, a program, or the User pressing "approve" in the desk. Moving an approval from a person to a program, or back, is a configuration change.

The design allows this, but it is not built now (decision 21).

## Since

The readings a change needs are sized to its shape ([ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md#readings-sized-to-the-change)). The merge action checks its own gate, and the head stays pinned while readings run ([ADR 0054](0054-a-rule-that-matters-is-held-by-a-power.md)).

## Status

Amended

## Amended

Successor: [ADR 0077](0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md).

The successor makes the reviewer's reading the default merge requirement.
