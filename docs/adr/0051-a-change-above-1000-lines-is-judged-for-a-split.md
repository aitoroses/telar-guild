# A change above 1,000 lines is judged for a split

2026-11-27 · build log, a design decision; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), the open note after decision 22 (Q20); spec story 16.

Decision 22's note left the size of a change open until judgment and Jev were modeled. Judgment and ladders were decided ([ADR 0018](0018-every-need-is-a-check-a-judgment-or-an-authorization.md)), and the spec's story 16 already asks for a split judgment above 1,000 lines.

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, decided it: a change above 1,000 changed lines triggers std's judgment "Can this be reviewed as one?", with the answers one or split, on the outcome's ladder. Split opens child outcomes. The reason recorded is that the User keeps pull requests under 1,000 lines.
