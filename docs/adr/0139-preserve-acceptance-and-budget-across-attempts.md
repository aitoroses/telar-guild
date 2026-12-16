# Preserve acceptance and budget across attempts

2026-12-16 · User decision. Amends [ADR 0138](0138-return-a-rejected-design-to-its-architect-on-the-same-outcome.md).

## Context

A delivery could use up its review rounds, acquire a new order and start again.
A reader could see design invariants without seeing the acceptance condition.
An external merge and an approval in the trail have different meanings.

## Decision

Carry the order's observable acceptance condition and subtraction into every reading.
The architect maps each proposed invariant to an obligation and compares a cheaper
alternative. The lead records why the design fits before Go. A redesign needs a
failed premise, evidence and a cost comparison. The line count stays advisory.

A project may set one time and spend budget for an order and all its parts. Each
independent result has one review allowance across its recorded replacements.
Rules depend on structured order attributes. Ambiguous rules are invalid.
Unknown prices keep the sum a lower bound. Stop new work at a limit, let running
turns finish and present one decision. Only the User can enlarge scope or budget.
The lead and chief must agree to defer disputed improvements. A notification
cannot authorize a waiver. A merge still needs evidence of the exact result,
checks on the default branch and publication where required.

Observe first. With no history, use the project's explicit base. Without a policy,
keep existing execution and show the available evidence.

## Status

Accepted
