# Composed project kinds merge their lists, and a project's own list replaces

2026-11-27 · build log, a design decision for the configuration; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 41.

Project kinds are composable presets ([ADR 0006](0006-a-project-is-a-configuration-file-built-from-composable-kinds.md)). When two kinds both set a list, such as the protocols a project's work may use, a naive merge keeps only the last one and drops the other's entries without a word.

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose that composed kinds take the union of their list settings, without duplicates, and that a list set explicitly on the project replaces the composed one. Composition never drops a protocol silently, and a project can still say exactly what it wants.

## Status

Accepted
