# telar-guild

A way of working for teams of people and agents that design, build, verify, and ship software. It is written as an installation of [telar](https://github.com/aitoroses/telar).

This repository defines the roles, protocols, messages, authorization classes, judgments, and trail queries. It names no person, company, account, or machine. It is built for any software team that wants one checked process for delivery. A team writes only its own `telar.config.ts` importing guild, and runs it with telar ([telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md)).

The specification lives in [telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1). Earlier discovery work is tagged `v0-discovery`.

## Getting started

A team installs a released guild with `telar` alone and no credential:

<!-- x-release-please-start-version -->

```sh
telar init github:aitoroses/telar-guild@v0.10.0
telar check
```

<!-- x-release-please-end -->

Each release carries `guild.telar.json` (the bundle `telar build` packs), `installation.mjs` and `installation.d.mts`, each with a build attestation: `gh attestation verify <file> --repo aitoroses/telar-guild`. guild is licensed under MIT OR Apache-2.0 ([LICENSE-MIT](LICENSE-MIT), [LICENSE-APACHE](LICENSE-APACHE)).

Follow [Configure your team](docs/how-to/configure-your-team.md) to initialize a team configuration with `telar`, validate it with `telar check`, and run your first `telar host --once` pass. Daily teams omit `initialCases` and talk directly to `chief-of-staff` in `bb`; `initialCases` is optional for scripted demos or automated benchmarks. Look up every team configuration field and its measures in [Team configuration](docs/reference/config.md).

To verify changes in this repository, run `just check`.

`just check` runs the telar release that `telar-pin.json` pins. On first use it downloads the asset for your machine with `gh`, checks its sha256 and verifies its build attestation. To develop against a telar checkout instead, build it there: `cargo build` gives `<checkout>/target/debug/telar`, and `pnpm --dir packages/telar build` builds the SDK. Then, in guild, run `pnpm add -D telar@link:<checkout>/packages/telar` and set `TELAR_BIN=<checkout>/target/debug/telar`. guild has no build step for telar, and CI refuses `TELAR_BIN`.

## How to read guild

### Reading order

Read these pages in order to configure a team or understand how guild works before looking at test plumbing. telar compiles guild into its wire spec, so guild holds no compiler.

1. [docs/how-to/configure-your-team.md](docs/how-to/configure-your-team.md): step-by-step walk to initialize, check, and run a team configuration.
2. [docs/how-to/improve-with-measures.md](docs/how-to/improve-with-measures.md): read a vital sign, change one config field, check and run the host, and compare.
3. [docs/reference/config.md](docs/reference/config.md): every team config field with its type, example, refusal, what it drives, what it records, and which measures read it.
4. [docs/reference/measures.md](docs/reference/measures.md): the `vital-signs` and `ack-measures` queries, vital-sign row shape, and vital-sign catalog.
5. [GLOSSARY.md](GLOSSARY.md): guild's domain words (User, chief of staff, outcome, Brief, reading, judgment). telar's core words live in [telar's GLOSSARY.md](https://github.com/aitoroses/telar/blob/main/GLOSSARY.md).
6. [modules/protocols/lib/guild.ts](modules/protocols/lib/guild.ts): the spec. Start with the fiche comment at the top, then read `guildInstallation` to see how roles, classes, messages, protocols, checks, and judgments fit together.
7. [modules/protocols/lib/roles.ts](modules/protocols/lib/roles.ts) and [modules/protocols/lib/classes.ts](modules/protocols/lib/classes.ts): the eight roles with their view policies (`all`, `lineage`, `blind`) and the nine authorization classes, including the four reserved classes only the User may authorize.
8. The protocol files in `modules/protocols/lib/`: [conversation.ts](modules/protocols/lib/conversation.ts) with [conversation-contracts.ts](modules/protocols/lib/conversation-contracts.ts), [outcome-protocol.ts](modules/protocols/lib/outcome-protocol.ts) with [outcome-contracts.ts](modules/protocols/lib/outcome-contracts.ts), and [reading.ts](modules/protocols/lib/reading.ts) (`proof` and `reading`).
9. The judgment ladders: [clarity.ts](modules/protocols/lib/clarity.ts) (`clarity`) and [sizing.ts](modules/protocols/lib/sizing.ts) (`design-size`, `result-size`, `seen`). Each is built with telar/std's `judgmentProtocol` and ships its override with `judgmentOverrideProtocol`. The `missed-ack` protocol is telar/std's `missedAckProtocol`, added in `guild.ts`.
10. [modules/messages/lib/kinds.ts](modules/messages/lib/kinds.ts), [modules/messages/lib/outcome-answers.ts](modules/messages/lib/outcome-answers.ts), and [modules/messages/lib/message-kinds.ts](modules/messages/lib/message-kinds.ts): the typed answers seats submit, and the messages (`ask-brief`, `brief-returned`) whose Briefs people read.
11. [modules/config/lib/schema.ts](modules/config/lib/schema.ts), [modules/config/lib/kinds.ts](modules/config/lib/kinds.ts), and [modules/config/lib/admit.ts](modules/config/lib/admit.ts): what a team configures and how `admitGuildConfig` validates it.
12. [installation/entry.ts](installation/entry.ts): what a team's `telar.config.ts` imports. `guild.config` admits the team's configuration and compiles its spec, and the file answers telar's install points (`admit`, `spec`, `pack`, `test`) and guild's checks and send hook. [installation/installation.d.mts](installation/installation.d.mts) is generated from it.
13. [modules/queries/index.ts](modules/queries/index.ts): the `vital-signs` and `ack-measures` queries, vital-sign row shape, and vital-sign catalog. The installation declares them with telar/std's `judgment-accuracy`, and `telar query <name>` runs any of them.
14. [modules/scenarios/lib/stories.ts](modules/scenarios/lib/stories.ts) and the `*-pack.ts` files in `modules/scenarios/lib/`: executable scenarios that prove each user story in the pinned `telar` binary.
15. [docs/adr/](docs/adr/): architectural decisions when you want the reason behind a rule.
16. [docs/reference/runners.md](docs/reference/runners.md): `guild/runner/bb/1`, its options, commands, and derived process grants.

### Protocols (who does what)

#### `conversation` ([conversation.ts](modules/protocols/lib/conversation.ts))

The root protocol: a thread (`subject`, `person`, or `ritual`) between the User and the chief of staff, with exchanges bounded by `maxExchangesPerConversation` per area.

1. `chief-of-staff` → records notes (`Note`, `Reply`) → stays in `talking`. This answer, `Order` and `CloseRequest` each emit `conversation-answered` to `lead`, which reaches the lead seated on the conversation's scope: on an escalation, the escalating outcome's project.
2. `user` or `chief-of-staff` → records a decision (`decide-*`) → requires authorization (`decide-as-user` delegates to `chief-of-staff` when away; reserved classes `money`, `credentials`, `people`, `irreversible` require `user`).
3. `chief-of-staff` → opens a project `outcome` (`Order`) → assigns the child outcome to `lead`.
4. `chief-of-staff` → asks the User for a decision (`ask-*`) → opens a `clarity` judgment on the Brief.
5. `clarity` → settles `yes` to emit `ask-brief` to `user` (`waiting-on-you`), or settles `missing` to emit `brief-returned` to `chief-of-staff` (`talking`).
6. `user` (or `chief-of-staff` on a non-reserved class when away) → answers (`UserReply` or `ResolveDecision`) → returns to `talking`.
7. `user` or `chief-of-staff` → requests close (`CloseRequest`) → enters `closing`, waits for all child cases to end, then moves to `closed`.

#### `outcome` ([outcome-protocol.ts](modules/protocols/lib/outcome-protocol.ts))

One unit of software delivery for a project, opened by `chief-of-staff` from a conversation or by `lead` splitting an outcome. From any active state, `lead` can escalate (`LeadEscalation`, bounded by `maxExchangesPerConversation`) into a `conversation` with `chief-of-staff`, scoped to the outcome's project.

1. `architect` → writes the design (`OutcomeDesign`) → checks `estimatedLines` against `sizeLimit` (bypassed when `changeKind` is `"move"`).
2. Guild → moves to `shaped` when within `sizeLimit` or `changeKind` is `"move"`, or opens `design-size` judgment when above `sizeLimit` (`one` goes to `shaped`, `split` goes to splitting).
3. `lead` → reads the design in `shaped`: `Reopen` returns it to `designing` (design reopens bounded by `maxReopenRounds`, default 1), and `LoopEscalation` goes to `chief-of-staff` once the bound is reached.
4. `lead` → gives `Go` (`go` class) → moves to `building`. With `readers: "full"` it also opens a blind `proof` case for `verifier`.
5. `builder` builds from the design and submits a result (after the `proof` is written, with `readers: "full"`): `Built`, or `AlreadyMet` with the head where the order is already met and `metBy`, a typed ref to that commit or PR (`changedLines` 0) → checks `changedLines` against `sizeLimit` (bypassed when `changeKind` is `"move"`; otherwise above `sizeLimit` opens `result-size` judgment for `one` or `split`).
6. Guild → opens one blind `reading` for `reviewer` → enters `reading`. With `readers: "full"` and `changeKind` `"new-shape"`, it opens `architect`, `verifier`, and `reviewer` readings instead.
7. `lead` → accepts (`Accept`, all readings `ready`) into `merging`, or reopens `building` (`Reopen`, result reopens bounded by `maxReopenRounds`, default 1), or submits `LoopEscalation` to `chief-of-staff` once the result-reopen bound is reached.
8. `lead` → merges (`Merge`, `merge` class for `lead` or `user`, requiring `ci.green` and `ready` readings) → moves to `released`.
9. Guild → verifies production via the project's `seenBy` setting (`production.seen` check, `seen` judgment with bounded retries, or `lead` submits `EndAtReleased` when none is set) → moves to `closing`.
10. `lead` → closes (`Close`, requiring `health.no-regression` and ended children), or `lead`, `user`, or `chief-of-staff` submits `CloseDespiteRegression` (authorized by `regressionClass`: `accept-regression` or `decide-as-user`) → moves to `closed`.
11. `lead` (when `design-size` or `result-size` settles `split`) → opens child `outcome` cases (`SplitPart`, bounded by `max-split-parts`), marks `SplitDone`, and closes once all child outcomes close (or abandons with `AbandonParts`).

#### `proof` ([reading.ts](modules/protocols/lib/reading.ts))

Opened automatically when `lead` gives `Go` on an outcome whose project resolves `readers` to `"full"`.

1. `verifier` → reads only the order (`blind` view) and records verification scenario refs (`ProofWritten`) → ends in `written`, unblocking the outcome's `Result`.

#### `reading` ([reading.ts](modules/protocols/lib/reading.ts))

One blind evaluation of a build result, assigned to `reviewer` by default, or to `architect`, `verifier`, or `reviewer` with `readers: "full"`.

1. Guild → routes the reading to its assigned reader (`architect`, `verifier`, or `reviewer`) with a `blind` view.
2. Reader → submits `Ready` or `Reopen` with typed findings (`verifier` also records ran scenarios; `reviewer` also records test findings) → ends in `ready` or `reopen`.

#### Judgments (`clarity`, `design-size`, `result-size`, `seen`) and overrides (`*-override`) ([clarity.ts](modules/protocols/lib/clarity.ts), [sizing.ts](modules/protocols/lib/sizing.ts))

Structured questions answered along a cost-ordered ladder (`clarity` uses `reviewer` cheap rung then `architect` strong rung; `design-size`, `result-size`, and `seen` share one ladder in `sizing.ts`: `reviewer` cheap rung, `architect` strong rung, then `user`).

1. Current rung → answers with option, probability, rationale, and cost → enters the policy check.
2. Policy check → settles when probability meets the rung's configured threshold, or climbs to the next rung.
3. Higher rung → may open `<question>-override` to record a superseding option and rationale → feeds `judgment-accuracy`.

#### `missed-ack` (telar/std's `missedAckProtocol`, added in [guild.ts](modules/protocols/lib/guild.ts))

Opened automatically when a message is not acknowledged within its declared `ack.within` window (`ask-brief`, `brief-returned`).

1. Role named in the message's miss policy (`chief-of-staff` for guild's built-in messages) → handles the missed acknowledgement and records a `note` → ends in `closed`.
