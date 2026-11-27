# Every scenario starts from a configuration

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 72, 73 and 81; [telar-proto#16](https://github.com/aitoroses/telar-proto/issues/16).

On 2026-11-27 the User (Aitor) chose one configuration schema with three uses (decision 72): a team's real configuration, test configurations composed from the same presets, and the presets themselves. Every scenario starts from a configuration.

guild exports a pack of generic scenarios. The CI of each `telar-guild-config` validates its configuration and runs that pack against it with a fake world, so a team learns that its configuration breaks guild's behavior before it runs.

Scenarios are written in code and run as data (decision 81): TypeScript templates, a builder and generators compile to `telar.scenario/1`, which any engine runs ([telar ADR 0016](https://github.com/aitoroses/telar/blob/main/docs/adr/0016-scenarios-are-written-in-code-and-run-as-data.md)). Each scenario names the user story it proves. Decision 73 had asked for a small TypeScript API that emits scenarios as data, so that moving to the final format would be mechanical. The final format is that same idea.

## Why

Test configurations written by hand drift from the real ones. Composing both from the same presets means a scenario exercises what a team actually runs.

## Consequences

- The scenario is the one test seam. A test asserts what a participant can observe: facts, debts, case states, query rows, panel pieces and configuration errors.
- How stories are counted is [ADR 0042](0042-every-user-story-has-a-scenario-gated-by-milestone.md).
