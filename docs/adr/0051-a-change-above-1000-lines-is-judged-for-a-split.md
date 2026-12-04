# A change above 1,000 lines is judged for a split

2026-11-27 · build log, a design decision; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), the open note after decision 22 (Q20); spec story 16.

Decision 22's note left the size of a change open until judgment and Jev were modeled. Judgment and ladders were decided ([ADR 0018](0018-every-need-is-a-check-a-judgment-or-an-authorization.md)), and the spec's story 16 already asks for a split judgment above 1,000 lines.

On 2026-11-27 the maintainer, running the build on the User's handover, decided it: a change above 1,000 changed lines triggers std's judgment "Can this be reviewed as one?", with the answers one or split, on the outcome's ladder. Split opens child outcomes. [ADR 0063](0063-releases-use-github-and-pr-size-is-a-judgment.md) sets the limit as a judgment.

## Generated files count apart

2026-11-28 · lessons from building Milestone A: [telar-guild#37](https://github.com/aitoroses/telar-guild/pull/37), [telar-guild#43](https://github.com/aitoroses/telar-guild/pull/43).

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that a generated artifact is not committed beside its source unless a decision says why, and that a size plan counts generated files apart from written ones, so the size judgment sees them. T5 came in at about 6,670 changed lines against about 3,450 planned. Most of the overshoot was each scenario stored twice, as its TypeScript builder and as its generated JSON. The Milestone A garden deleted the committed copies, and the suite refuses them since ([telar-guild#43](https://github.com/aitoroses/telar-guild/pull/43)).

The design's estimate is judged first and the result again.

## Status

Amended

## Amended

Successor: [ADR 0063](0063-releases-use-github-and-pr-size-is-a-judgment.md).
Successor: [ADR 0080](0080-pr-size-counts-production-lines.md).

The successor records the soft limit.

ADR 0080 counts only production lines against it, so generated files no longer count at all.
