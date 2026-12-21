# Retro and Garden answer different questions

2026-12-21. Refs #202 and #206. Extends
[ADR 0122](0122-retro-learns-from-execution.md) and
[ADR 0123](0123-garden-tests-proposals-in-isolation.md).

## Decision

**Retro improves the decisions agents make.** Start with a decision in real
work. Reconstruct the goal, the evidence available at the time and the
consequences. What would have helped the agent choose well?

**Garden reduces the decisions agents need to make.** Start with the
repository. Which choice could the code, architecture or tooling make
correctly by default? Look for opportunities even when all deliveries pass.

## Consequences

The chief can open either investigation independently. Neither gates the
other. Both can propose a repository change. If they uncover the same
problem, reuse its key and combine the evidence before ordering work.

Prefer removing a choice to documenting it. A clearer module boundary can
settle where code belongs. A type can rule out an invalid state. A fast,
deterministic check can catch a mistake before review. Measure the cost
of each safeguard and keep instructions for decisions that need judgment.

The existing [follow-up](0142-investigate-participations-and-revisit-delivered-changes.md)
applies to proposals from either role. Retro gathers comparable observations
after delivery. The chief judges the effect against the original criterion.

## Status

Accepted
