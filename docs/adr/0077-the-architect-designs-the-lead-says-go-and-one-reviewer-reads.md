# The architect designs, the lead says go, and one reviewer reads

The maintainer, 2026-12-01 (W68, item 5b), with the "architect designs" half of the archived W66 change. Amends [ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md), [ADR 0010](0010-a-merge-needs-green-ci-and-three-readings-on-the-same-head.md), [ADR 0047](0047-no-builder-starts-without-a-reviewed-design.md) and [ADR 0059](0059-architect-design-review-resumes-after-p4.md).

guild's default `outcome` flow is:

1. The lead orders.
2. The architect writes the design. It answers `outcome-design` in `designing`, so the builder never designs.
3. The lead reads the design and says `Go`, or reopens it with findings. There is no separate design reading.
4. The builder builds from the design.
5. One reviewer reads the result blind.
6. The lead accepts, the change merges, and production is seen.

**Extra readers are opt-in.** The `readers` setting, in the team defaults or a project's overrides, is `"reviewer"` by default. `"full"` restores the verifier's proof at `Go` and, on a design that changes shape, the architect's, the verifier's and the reviewer's blind readings of the result.

**The reopen bound is 1.** `maxReopenRounds` defaults to 1 for both the design loop and the result loop. A second reopen is refused, and the lead escalates to a conversation with the chief of staff. A team or project may still set 2.

## Why

Three readings and a design reading cost more than they caught on most outcomes. A builder that also designs judges its own plan, and the architect that read the design had to rebuild the builder's reasoning. When the architect writes the design and the lead accepts it, the builder starts from a plan someone else owns, and the reviewer's reading is the one that broke acceptance criteria the proof passed ([ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md), "Readings sized to the change").

## Consequences

- A merge needs green CI and the required readings on the same head: the reviewer's by default, or all three with `readers: "full"` and a shape change.
- The proof scenarios join the regression set only where `readers` is `"full"`.
- The archived change's area-architect design reading and consults are not part of this decision.

## Status

Amended

## Amended

Successor: [ADR 0091](0091-reading-and-merge-reopens-have-their-own-bounds.md).

The reopen bound defaults to 2, and reading and merge reopens are counted apart.
