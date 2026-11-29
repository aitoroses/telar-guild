# guild calls the pinned telar binary and never re-implements a check

2026-11-27 · build log, a design decision for the first milestone; [telar ADR 0019](https://github.com/aitoroses/telar/blob/main/docs/adr/0019-there-is-one-telar-binary-and-the-runner-is-a-library.md).

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose that telar ships one `telar` binary from its first engine slice, with commands such as `telar scenario run` and `telar check scenario`, and that guild calls a pinned version of that binary rather than re-implementing any check in TypeScript.

Each rule then has one home. The first milestone ran scenarios in two partitions: `core` scenarios with no plugin, and `config` scenarios with guild's configuration plugin ([ADR 0048](0048-guilds-configuration-code-runs-in-scenarios-as-a-stdio-plugin.md)). [ADR 0064](0064-guild-declares-a-specification-for-telar.md) governs how telar loads the installation.

## Evidence is produced, not accepted

2026-11-28 · lessons from building Milestone A: [telar-guild#23](https://github.com/aitoroses/telar-guild/pull/23), [telar-guild#24](https://github.com/aitoroses/telar-guild/pull/24).

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that a gate counts only what the same run executed with the pinned engine, and that the pin is a source commit built through one trusted path. A binary that only reports the pinned version is refused. T3's proof passed while its story gate could be met by a hand-written report and its pin accepted any binary with the right version string.

## Status

Accepted
