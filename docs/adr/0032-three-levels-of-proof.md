# Three levels of proof

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 71, 74 and 76.

On 2026-11-27 the User (Aitor) chose three levels of proof (decision 71):

- **A: synthetic scenarios.** Deterministic, on every commit, under 10 seconds.
- **B: replay of real recordings.** Run locally and nightly, with an anonymized slice in CI. It asserts invariants: every debt has a shape, every Brief validates, every query decodes, and every panel renders.
- **C: decision-level shadow.** guild's judgments and reactions run over real history, where the truth is known from what happened (decision 74(a)).

## Status

Amended

## Superseded

Successor: [ADR 0019](0019-ladders-start-conservative-and-calibrate-on-guilds-own-corrections.md).

Decision 76 replaced level C: ladders start conservative and calibrate live on guild's own corrections instead ([ADR 0019](0019-ladders-start-conservative-and-calibrate-on-guilds-own-corrections.md)). It also set what level B replays: guild's own trails, starting with the pilot, not operator's history ([ADR 0001](0001-guild-is-rebuilt-from-its-spec-in-a-clean-room.md)). So guild has levels A and B.

## A check is proved by someone else's bug

2026-11-28 · lessons from building Milestone A: [telar#51](https://github.com/aitoroses/telar/pull/51), [telar#58](https://github.com/aitoroses/telar/pull/58).

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that a formal or test check is accepted only after an independent reader writes mutants of their own and the check catches them. Those mutants join the suite. The engine's formal checks caught all 9 bugs their author seeded and 4 of 8 written by an independent reader. Three properties checked a weaker proxy than their name: that a call succeeded, a count of entries, or a state not yet seen.
