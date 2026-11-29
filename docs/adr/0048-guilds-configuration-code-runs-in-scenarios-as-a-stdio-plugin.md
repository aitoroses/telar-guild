# guild's configuration code runs in scenarios as a stdio plugin

2026-11-27 · build log, a design decision for the first milestone; [telar ADR 0023](https://github.com/aitoroses/telar/blob/main/docs/adr/0023-an-installation-extends-a-scenario-run-through-a-stdio-hook.md).

guild's configuration is TypeScript: it validates a configuration, composes presets and resolves settings. Scenarios must prove that behavior, for example that a raw configuration with three errors reports all three.

One proposal kept the first milestone free of JavaScript by resolving the configuration at compile time into spec data, with configuration assertions as expectations on that data. It was rejected: it could not prove an invalid configuration's errors without faking them.

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose that guild's configuration code runs inside a scenario run as a stdio plugin, through telar's stdio extension hook. The scenario then runs guild's real validation, composition and resolution, and the plugin's answers are recorded so that a replay needs no plugin.

How the configuration is admitted is [ADR 0050](0050-a-configuration-is-admitted-through-one-path.md).

## Status

Superseded

## Superseded

Successor: [ADR 0064](0064-guild-declares-a-specification-for-telar.md).

The stdio setup above records the first milestone.
