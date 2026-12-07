# A routing rule can match a design size

2026-12-07 · outcome c-000576 (design f-021088, go f-021105), on the maintainer's decision of 2026-12-07, which the User delegated. Amends [ADR 0078](0078-scoped-routing-and-account-definitions-live-in-team-configuration.md).

Every builder ran on the largest model whatever the size of its change, while most designs are small. A team wants small builds on a cheaper model and keeps large ones on the larger model. The size a design commits to is already on the outcome case as `data.estimatedLines`, recorded from the architect's design.

- **`routing[].match.maxEstimatedLines`** is an optional non-negative integer. A rule with it matches only a seat bound to a case whose `data.estimatedLines` is a number at most the bound. A seat with no such number (a builder woken before its design, a seat on a non-outcome case, a seat bound by field or ancestor) never matches a bounded rule.
- **The bound breaks ties, it adds no weight.** Specificity stays `project` (8) > `area` (4) > `topicKind` (2) > `role` (1). Among matching rules of equal weight, a bounded rule beats an unbounded one and the smaller bound beats a larger one, so resolution does not depend on rule order. A project- or area-scoped rule still beats a size-only rule.
- **The bound is part of the scope.** Admission treats `{ role: "builder" }` and `{ role: "builder", maxEstimatedLines: 150 }` as distinct scopes and refuses two rules with the same bound as `DuplicateRoutingScope`. A negative, fractional or non-numeric bound is refused with `InvalidValue` or `InvalidType`.
- **guild's bb runner resolves it.** It reads the bound case's `estimatedLines` through `powers.read.case` with the area and topic kind it already reads. telar does not interpret `rules.routing`, so telar needs no change.
- **The threshold and the model live in the team's configuration.** guild code names no model and no number.

## Why

A tie-break keeps every existing configuration resolving exactly as it did and keeps a team's narrower project scope in charge. Routing on the design's estimate, not on the built size, decides the model before the builder starts, which is the only point where the choice saves anything. An unknown size goes to the unbounded rule, so a missing estimate never lowers quality.

## Status

Accepted
