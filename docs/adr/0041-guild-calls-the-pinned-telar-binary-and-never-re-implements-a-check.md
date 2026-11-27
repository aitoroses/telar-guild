# guild calls the pinned telar binary and never re-implements a check

2026-11-27 · build log, a design decision for the first milestone; [telar ADR 0019](https://github.com/aitoroses/telar/blob/main/docs/adr/0019-there-is-one-telar-binary-and-the-runner-is-a-library.md).

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose that telar ships one `telar` binary from its first engine slice, with commands such as `telar scenario run` and `telar check scenario`, and that guild calls a pinned version of that binary rather than re-implementing any check in TypeScript.

Each rule then has one home. guild's CI runs scenarios in two partitions: `core` scenarios with no plugin, and `config` scenarios with guild's configuration plugin ([ADR 0048](0048-guilds-configuration-code-runs-in-scenarios-as-a-stdio-plugin.md)). guild's TypeScript tooling builds scenarios and configurations, and telar checks and runs them.
