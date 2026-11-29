# telar-guild

A way of working for teams of people and agents that design, build, verify, and ship software. It is written as an installation of [telar](https://github.com/aitoroses/telar).

This repository defines the roles, protocols, messages, authorization classes, judgments, and trail queries. It names no person, company, account, or machine. It is built for any software team that wants one checked process for delivery. A team writes only its own `telar.config.ts` importing guild, and runs it with telar ([telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md)).

The specification lives in [telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1). Earlier discovery work is tagged `v0-discovery`.

## Commands a team runs

A team drives guild through the `telar` CLI ([telar ADR 0043](https://github.com/aitoroses/telar/blob/main/docs/adr/0043-the-cli-has-one-verb-per-act-and-takes-its-context-from-the-configuration.md)). Context comes from `telar.config.ts` in the team's repository, the installation home on the machine, and `TELAR_SEAT`.

- `telar init <installation>`: write a starting `telar.config.ts`, `telar.lock`, and `tsconfig.json`.
- `telar check`: lock imports, type-check the configuration, run guild's admission, verify the compiled spec, and replay guild's scenario pack on a fake world.
- `telar adopt`: inspect a spec or seating version change and adopt it under the governing class (`decide-as-user`).
- `telar host [--once]`: run the installation, create its home on first run, and advance seats and world checks.

Inside a seat (`TELAR_SEAT=<name>/<seat>`):

- `telar show`: list the seat's open debts, cases, and messages. Without `TELAR_SEAT`, show the host view.
- `telar read <message>`: print a message and record that it was read.
- `telar answer <case> [file]`: print a draft without a file, or check and submit an answer with one.

### Stand-in host (until `telar host` lands in [telar#126](https://github.com/aitoroses/telar/issues/126))

1. In a fresh guild worktree, run `pnpm install --frozen-lockfile` from the worktree root.
2. Open an order with `node scripts/pilot-host.ts order <order.json>`.
3. Advance the run with `node scripts/pilot-host.ts tick`.

To verify changes in this repository, run `just check`.

## How to read guild

### Reading order

Read these files in order to see what guild does before looking at lowering or test plumbing:

1. [GLOSSARY.md](GLOSSARY.md): guild's domain words (User, chief of staff, outcome, Brief, reading, judgment). telar's core words live in [telar's GLOSSARY.md](https://github.com/aitoroses/telar/blob/main/GLOSSARY.md).
2. [modules/protocols/lib/guild.ts](modules/protocols/lib/guild.ts): the installation entry point. Start with the fiche comment at the top, then read `guildInstallation` to see how roles, classes, messages, protocols, checks, and judgments fit together.
3. [modules/protocols/lib/roles.ts](modules/protocols/lib/roles.ts) and [modules/protocols/lib/classes.ts](modules/protocols/lib/classes.ts): the eight roles with their view policies (`all`, `lineage`, `blind`) and the nine authorization classes, including the four reserved classes only the User may authorize.
4. The protocol files in `modules/protocols/lib/`: [conversation.ts](modules/protocols/lib/conversation.ts), [outcome-protocol.ts](modules/protocols/lib/outcome-protocol.ts), [reading.ts](modules/protocols/lib/reading.ts) (`proof` and `reading`), [judgment.ts](modules/protocols/lib/judgment.ts) (with [sizing.ts](modules/protocols/lib/sizing.ts) and [override.ts](modules/protocols/lib/override.ts)), and [missed-ack.ts](modules/protocols/lib/missed-ack.ts). Skip `builder.ts`, `compile.ts`, `field-table.ts`, `lower-schema.ts`, `schema-validate.ts`, and `types.ts` on a first pass. Those compile guild into telar's wire spec.
5. [modules/messages/lib/kinds.ts](modules/messages/lib/kinds.ts), [modules/messages/lib/outcome-answers.ts](modules/messages/lib/outcome-answers.ts), and [modules/messages/lib/brief.ts](modules/messages/lib/brief.ts): the typed answers seats submit and the Briefs people read.
6. [modules/config/lib/schema.ts](modules/config/lib/schema.ts), [modules/config/lib/kinds.ts](modules/config/lib/kinds.ts), and [modules/config/lib/admit.ts](modules/config/lib/admit.ts): what a team configures (areas, projects built from composable kinds, repos, recipes, CI checks, production checks, health measures, seating, accounts, and defaults) and how `admitGuildConfig` validates it.
7. [modules/queries/index.ts](modules/queries/index.ts): read-only SQL queries over the trail (`ack-measures` and `judgment-accuracy`).
8. [modules/scenarios/lib/stories.ts](modules/scenarios/lib/stories.ts) and the `*-pack.ts` files in `modules/scenarios/lib/`: executable scenarios that prove each user story in the pinned `telar` binary.
9. [docs/adr/](docs/adr/): architectural decisions when you want the reason behind a rule.

### Protocols (who does what)

**`conversation`** ([conversation.ts](modules/protocols/lib/conversation.ts)). The root protocol. It holds a thread (subject, person, or ritual) between the User and the chief of staff. The chief of staff records notes, records decisions, and opens child `outcome` cases for a project's lead. Decisions require authorization: the User authorizes any class, the chief of staff may decide `decide-as-user` when the User is away, and only the User may authorize the four reserved classes (`money`, `credentials`, `people`, `irreversible`). When the chief of staff asks the User for a decision, guild runs a `clarity` judgment on the Brief first. If clear, guild emits `ask-brief` and waits for the User. If context is missing, guild emits `brief-returned` to the chief of staff. Exchanges are bounded (default 50, configurable per area), and the conversation closes once all child cases end.

**`outcome`** ([outcome-protocol.ts](modules/protocols/lib/outcome-protocol.ts)). One unit of software delivery for a project, opened by the chief of staff from a conversation or by a lead splitting a large outcome. The builder writes a design first. If `estimatedLines` exceeds `sizeLimit` (1000), a `design-size` judgment decides whether to continue as one or split into up to 10 child outcomes. The architect reviews the design blindly, and once ready the lead gives `Go` (`go` class), which starts building and opens a blind `proof` case for the verifier. After the verifier finishes the proof and the builder delivers a `Result`, `changedLines` above `sizeLimit` triggers a `result-size` judgment. Guild then opens blind `reading` cases: `reviewer` alone when `changesShape` is false, or `architect`, `verifier`, and `reviewer` together when `changesShape` is true. The lead accepts into merging or reopens building. Reopens are bounded (default 2, configurable to 1 or 2). Once the bound is reached, the lead cannot reopen again and must submit `LoopEscalation`, which opens a conversation with the chief of staff. Under the `merge` class (`lead` or `user`), the lead merges once `ci.green` passes and all current-round readings are `ready`. After release, guild verifies production using the project's configured path (`production.seen` check, `seen` judgment with up to 5 retries, or `EndAtReleased` when none is set). The outcome closes once `health.no-regression` passes, or `CloseDespiteRegression` is authorized under `accept-regression` or `decide-as-user`. The lead can escalate to the chief of staff from any active state.

**`proof`** ([reading.ts](modules/protocols/lib/reading.ts)). Opened automatically when the lead gives `Go` on an outcome. The verifier works with a blind view of the build and writes the verification scenarios from the order (`project`, `title`, `doneWhen`, `subtraction`). The outcome cannot leave `building` until the verifier records those scenario refs and closes the proof case as `written`.

**`reading`** ([reading.ts](modules/protocols/lib/reading.ts)). One blind evaluation of a design or build result, assigned to `architect`, `verifier`, or `reviewer`. The reader answers `Ready` or `Reopen` with typed findings. The verifier also records which scenarios it ran, and the reviewer also records test findings. Every reading for the active round must end `ready` before the lead can advance the design, accept the result, or merge.

**Judgments (`clarity`, `design-size`, `result-size`, `seen`) and overrides (`*-override`)** ([judgment.ts](modules/protocols/lib/judgment.ts), [sizing.ts](modules/protocols/lib/sizing.ts), [override.ts](modules/protocols/lib/override.ts)). Structured questions answered along a cost-ordered ladder of rungs. `clarity` checks whether a Brief is ready for the User (`reviewer` cheap rung at 0.9, then `architect` strong rung). `design-size`, `result-size`, and `seen` use the default ladder (`reviewer` cheap rung at 0.9, `architect` strong rung at 0.8, then `user`). Each rung returns an option, probability, rationale, and cost. If the probability meets the rung's threshold the judgment settles, and otherwise it climbs to the next rung. Every multi-rung judgment also installs a `<question>-override` protocol so a higher rung can record a superseding answer on the trail for accuracy tracking.

**`missed-ack`** ([missed-ack.ts](modules/protocols/lib/missed-ack.ts)). Opened automatically when a message is not acknowledged before its deadline (4 hours for `ask-brief`, 1 hour for `brief-returned`). The role named in the message's miss policy (the chief of staff for guild's built-in messages) handles the missed acknowledgement and records a note to close the case.
