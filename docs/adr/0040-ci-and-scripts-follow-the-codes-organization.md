# CI and scripts follow the code's organization

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 13.

On 2026-11-27 the User (Aitor) chose that CI and each repo's scripts follow the same organization and architecture principles as the code, over treating them as glue held to a lower standard. Queries are held to the same bar ([ADR 0014](0014-the-trail-is-the-one-truth-and-queries-are-plain-sql-with-effect-schema.md)).

The code is TypeScript checked strictly, Effect 4 with subpath imports, and modules with one public surface, a private `lib/` and tests beside them. Scripts and CI steps are held to those same conventions and checks. A slow or tangled check slows every change, and the feedback loop's durations are measured ([ADR 0021](0021-vital-signs-are-named-queries-one-family-per-goal.md)).
