# telar-guild

A way of working for teams of people and agents that design, build, verify, and ship software. It is written as an installation of [telar](https://github.com/aitoroses/telar).

This repository defines the roles, protocols, messages, authorization classes, judgments, and trail queries. It names no person, company, account, or machine. It is built for any software team that wants one checked process for delivery. A team writes only its own `telar.config.ts` importing guild, and runs it with telar ([telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md)).

The specification lives in [telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1). Earlier discovery work is tagged `v0-discovery`.

## Getting started

A team installs a released guild with `telar` alone and no credential:

<!-- x-release-please-start-version -->

```sh
telar init github:aitoroses/telar-guild@v0.55.0
telar check
```

<!-- x-release-please-end -->

Each release carries `guild.telar.json` (the bundle `telar build` packs), `installation.mjs` and `installation.d.mts`, each with a build attestation: `gh attestation verify <file> --repo aitoroses/telar-guild`. guild is licensed under MIT OR Apache-2.0 ([LICENSE-MIT](LICENSE-MIT), [LICENSE-APACHE](LICENSE-APACHE)).

Follow [Configure your team](docs/how-to/configure-your-team.md) to initialize a team configuration with `telar`, validate it with `telar check`, and run your first `telar host --once` pass. Daily teams omit `initialCases` and talk directly to `chief-of-staff` in `bb`; `initialCases` is optional for scripted demos or automated benchmarks. Browse the full documentation index in [docs/README.md](docs/README.md).

To verify changes in this repository, run `just check`. It runs `telar explore` at the depth `explore_depth` in the `justfile` sets, and CI runs it on every change ([ADR 0087](docs/adr/0087-just-check-explores-at-the-deepest-depth-that-fits.md)).

`just check` runs the telar release that `telar-pin.json` pins. On first use it downloads the asset for your machine with `gh`, checks its sha256 and verifies its build attestation. Every 10 minutes `.github/workflows/telar-pin.yml` runs `scripts/bump-telar-pin.sh`, which opens a PR on a branch under `auto/` that moves `telar-pin.json` and the release workflow's telar commit to each new verified telar release and runs its CI. The release workflow merges it once that run is green ([ADR 0092](docs/adr/0092-guild-opens-a-pin-bump-pr-for-each-telar-release.md), [ADR 0099](docs/adr/0099-guild-releases-through-telars-shared-release-workflow.md)). Pull request titles follow Conventional Commits 1.0.0 as checked by `.github/workflows/pr-title.yml` and reported by `.github/workflows/telar-pin.yml` ([ADR 0111](docs/adr/0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md)). To develop against a telar checkout instead, build it there: `cargo build` gives `<checkout>/target/debug/telar`, and `pnpm --dir packages/telar build` builds the SDK. Then, in guild, run `pnpm add -D telar@link:<checkout>/packages/telar` and set `TELAR_BIN=<checkout>/target/debug/telar`. guild has no build step for telar, and CI refuses `TELAR_BIN`.

<a id="how-to-read-guild"></a>
<a id="reading-order"></a>

## Documentation

Start from [docs/README.md](docs/README.md):

- **Quick Start**: [Configure your team](docs/how-to/configure-your-team.md).
- **Learn** (in reading order): [Why guild](docs/learn/why-guild.md), [Work and roles](docs/learn/work-and-roles.md), [Needs and messages](docs/learn/needs-and-messages.md), [Configuration and seating](docs/learn/configuration-and-seating.md), and [Measures and health](docs/learn/measures-and-health.md).
- **Guides** include [Improve with measures](docs/how-to/improve-with-measures.md) and [Run Retro and Garden](docs/how-to/run-retro-and-garden.md).
- **Reference**: [Exports](docs/reference/exports.md), [Team configuration](docs/reference/config.md), [Vital-sign measures](docs/reference/measures.md), and [Guild seat runners](docs/reference/runners.md).
- **Glossary and ADRs**: [GLOSSARY.md](GLOSSARY.md) (with [telar's GLOSSARY.md](https://github.com/aitoroses/telar/blob/main/GLOSSARY.md)) and [docs/adr/](docs/adr/).

<a id="protocols-who-does-what"></a>

### Protocols

Protocol walkthroughs live in [Learn](docs/learn/work-and-roles.md):

- <a id="conversation-conversationts"></a>`conversation`: [Conversations and topics](docs/learn/work-and-roles.md#conversations-and-topics)
- <a id="outcome-outcome-protocolts"></a>`outcome`: [Outcomes and orders](docs/learn/work-and-roles.md#outcomes-and-orders)
- [Retro and Garden](docs/learn/measures-and-health.md#retro-and-garden) and [Improvements](docs/learn/measures-and-health.md#improvements)
- <a id="proof-readingts"></a>`proof` and <a id="reading-readingts"></a>`reading`: [Proofs and readings](docs/learn/work-and-roles.md#proofs-and-readings)
- <a id="judgments-clarity-design-size-result-size-seen-and-overrides--override-clarityts-sizingts"></a>Judgments and overrides: [Judgments, questions, and ladders](docs/learn/needs-and-messages.md#judgments-questions-and-ladders)
- <a id="missed-ack-telarstds-missedackprotocol-added-in-guildts"></a>`missed-ack`: [Briefs, typed refs, and acks](docs/learn/needs-and-messages.md#briefs-typed-refs-and-acks)

## Source layout

Once you have read Learn, start in these files to inspect the implementation. telar compiles guild into its wire spec, so guild holds no compiler.

- [modules/protocols/lib/guild.ts](modules/protocols/lib/guild.ts): the compiled installation spec (`guildInstallation`), roles ([roles.ts](modules/protocols/lib/roles.ts)), classes ([classes.ts](modules/protocols/lib/classes.ts)), protocols ([conversation.ts](modules/protocols/lib/conversation.ts), [outcome-protocol.ts](modules/protocols/lib/outcome-protocol.ts), [reading.ts](modules/protocols/lib/reading.ts)), and judgments ([clarity.ts](modules/protocols/lib/clarity.ts), [sizing.ts](modules/protocols/lib/sizing.ts)).
- [modules/messages/lib/message-kinds.ts](modules/messages/lib/message-kinds.ts): typed answers and person-facing message kinds (`area-opened`, `ask-brief`, `brief-returned`, `conversation-answered`).
- [modules/config/lib/admit.ts](modules/config/lib/admit.ts): team configuration schemas ([schema.ts](modules/config/lib/schema.ts)), project kinds ([kinds.ts](modules/config/lib/kinds.ts)), and `admitGuildConfig`.
- [installation/entry.ts](installation/entry.ts): the published entry point (`guild.config`, `declare`, `call`) and its generated declarations ([installation/installation.d.mts](installation/installation.d.mts)).
- [modules/queries/index.ts](modules/queries/index.ts): decisions, vital signs, investigation context and improvement history.
- [modules/scenarios/lib/stories.ts](modules/scenarios/lib/stories.ts): executable `telar.scenario/1` packs proved in the pinned `telar` binary.
