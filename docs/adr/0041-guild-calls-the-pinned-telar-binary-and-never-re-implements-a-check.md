# guild calls the pinned telar binary and never re-implements a check

2026-11-27 · build log, a design decision for the first milestone; [telar ADR 0019](https://github.com/aitoroses/telar/blob/main/docs/adr/0019-there-is-one-telar-binary-and-the-runner-is-a-library.md).

On 2026-11-27 the maintainer, running the build on the User's handover, chose that telar ships one `telar` binary from its first engine slice, with commands such as `telar scenario run` and `telar check scenario`, and that guild calls a pinned version of that binary rather than re-implementing any check in TypeScript.

Each rule then has one home. The first milestone ran scenarios in two partitions: `core` scenarios with no plugin, and `config` scenarios with guild's configuration plugin ([ADR 0048](0048-guilds-configuration-code-runs-in-scenarios-as-a-stdio-plugin.md)). [ADR 0064](0064-guild-declares-a-specification-for-telar.md) governs how telar loads the installation.

## Evidence is produced, not accepted

2026-11-28 · lessons from building Milestone A: [telar-guild#23](https://github.com/aitoroses/telar-guild/pull/23), [telar-guild#24](https://github.com/aitoroses/telar-guild/pull/24).

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that a gate counts only what the same run executed with the pinned engine, and that the pin is a source commit built through one trusted path. A binary that only reports the pinned version is refused. T3's proof passed while its story gate could be met by a hand-written report and its pin accepted any binary with the right version string.

## The pin is a verified release asset

2026-11-30 · telar release step 5a ([telar#290](https://github.com/aitoroses/telar/pull/290), W47).

On 2026-11-30 the maintainer, on the release order for telar 0.1.0, chose that the trusted path is telar's published release asset, not a source build. `telar-pin.json` names a version, its tag, the tag's commit and each target's asset sha256. guild runs the asset only after its sha256 equals the pin and `gh attestation verify` accepts its build attestation from telar's `release.yml` at the pinned commit, with self-hosted runners denied. The binary is cached with the sha256 it had when it was verified and refused if it changes. A binary that only reports the pinned version is still refused. Outside CI, `TELAR_BIN` points at a developer's own telar build, and CI refuses it, so a gate always runs the verified asset. The from-source build, its Rust toolchain and its cache leave guild.

## Status

Amended

## Amended

Successor: [ADR 0092](0092-guild-opens-a-pin-bump-pr-for-each-telar-release.md)

A scheduled workflow bumps the pin for each new telar release, from assets it verifies the same way.
