# telar-guild

A way of working for teams of people and agents that design, build, verify, and ship software. It is written as an installation of [telar](https://github.com/aitoroses/telar).

This repository defines the roles, protocols, messages, authorization classes, judgments, and trail queries. It names no person, company, account, or machine. It is built for any software team that wants one checked process for delivery. A team writes only its own `telar.config.ts` importing guild, and runs it with telar ([telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md)).

The specification lives in [telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1). Earlier discovery work is tagged `v0-discovery`.

## Commands a team runs

These are the verbs of [telar ADR 0043](https://github.com/aitoroses/telar/blob/main/docs/adr/0043-the-cli-has-one-verb-per-act-and-takes-its-context-from-the-configuration.md). Until each lands, `telar --help` lists the ones the binary has.

Context comes from `telar.config.ts` in the team's repository, the installation home on the machine, and `TELAR_SEAT`.

- `telar init <installation>`: write a starting `telar.config.ts`, `telar.lock`, and `tsconfig.json`.
- `telar check`: lock imports, type-check the configuration, run guild's admission, verify the compiled spec, and replay guild's scenario pack on a fake world.
- `telar adopt`: inspect a spec or seating version change and adopt it under the governing class (`decide-as-user`).
- `telar host [--once]`: run the installation, create its home on first run, and advance seats and world checks.

Inside a seat (`TELAR_SEAT=<name>/<seat>`):

- `telar show`: list the seat's open debts, cases, and messages. Without `TELAR_SEAT`, show the host view.
- `telar read <message>`: print a message and record that it was read.
- `telar answer <case> [file]`: print a draft without a file, or check and submit an answer with one.

### Open the first conversation

1. In `telar.config.ts`, declare an area and add one conversation to `initialCases`. Keep the import `telar init` wrote:

   ```ts
   export default guild.config({
     name: "acme",
     areas: [{ id: "web" }],
     initialCases: [
       { area: "web", title: "Getting started", question: "What should we ship first?" },
     ],
     seating: { runner: "bb" },
   });
   ```

   An opening is a conversation `{ area, title, question }` between the User and the chief of staff, or an outcome `{ project, title, doneWhen, subtraction }`. `telar check` refuses an opening whose area or project the configuration does not declare, with its path and a fix.

2. Run `telar check`, then `telar host --once`. Each pass opens every opening that the trail does not hold yet, keyed by its content. Running the host again opens nothing, an opening added later opens on the next pass, and editing an opening's text opens a new case. The host seats roles with `seating.runner`, and the host view lists them in `seats`, for example `{"seat":"s-000001","role":"chief-of-staff"}`.
3. Read that seat's view with the seat id from `seats`: `TELAR_SEAT=acme/s-000001 telar show`.

To verify changes in this repository, run `just check`.

## How to read guild

### Reading order

Read these pages in order to configure a team or understand how guild works before looking at test plumbing. telar compiles guild into its wire spec, so guild holds no compiler.

1. [docs/how-to/configure-your-team.md](docs/how-to/configure-your-team.md): step-by-step walk to initialize, check, and run a team configuration.
2. [docs/how-to/improve-with-measures.md](docs/how-to/improve-with-measures.md): read a vital sign, change one config field, adopt the change, and compare.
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
13. [modules/queries/index.ts](modules/queries/index.ts): the `vital-signs` and `ack-measures` queries, vital-sign row shape, and vital-sign catalog. The installation declares them with telar/std's `judgment-accuracy`, and `telar show <query>` runs any of them.
14. [modules/scenarios/lib/stories.ts](modules/scenarios/lib/stories.ts) and the `*-pack.ts` files in `modules/scenarios/lib/`: executable scenarios that prove each user story in the pinned `telar` binary.
15. [docs/adr/](docs/adr/): architectural decisions when you want the reason behind a rule.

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

1. `builder` → submits the design (`OutcomeDesign`) → checks `estimatedLines` against `sizeLimit`.
2. Guild → opens a blind `reading` for `architect` when within `sizeLimit`, or opens `design-size` judgment when above `sizeLimit` (`one` goes to `architect` reading, `split` goes to splitting).
3. `architect` → finishes design `reading` → `ready` moves to `shaped`; `reopen` lets `lead` reopen `designing` (design reopens bounded by `maxReopenRounds`), or submit `LoopEscalation` to `chief-of-staff` once the design-reopen bound is reached.
4. `lead` → gives `Go` (`go` class) → moves to `building` and opens a blind `proof` case for `verifier`.
5. `verifier` writes `proof` and `builder` submits a result: `Built`, or `AlreadyMet` with the head where the order is already met and `metBy`, a typed ref to that commit or PR (`changedLines` 0) → checks `changedLines` against `sizeLimit` (above `sizeLimit` opens `result-size` judgment for `one` or `split`).
6. Guild → opens blind `reading` cases (`reviewer` alone when `changesShape` is false; `architect`, `verifier`, and `reviewer` when `changesShape` is true) → enters `reading`.
7. `lead` → accepts (`Accept`, all readings `ready`) into `merging`, or reopens `building` (`Reopen`, result reopens bounded by `maxReopenRounds`), or submits `LoopEscalation` to `chief-of-staff` once the result-reopen bound is reached.
8. `lead` → merges (`Merge`, `merge` class for `lead` or `user`, requiring `ci.green` and `ready` readings) → moves to `released`.
9. Guild → verifies production via the project's `seenBy` setting (`production.seen` check, `seen` judgment with bounded retries, or `lead` submits `EndAtReleased` when none is set) → moves to `closing`.
10. `lead` → closes (`Close`, requiring `health.no-regression` and ended children), or `lead`, `user`, or `chief-of-staff` submits `CloseDespiteRegression` (authorized by `regressionClass`: `accept-regression` or `decide-as-user`) → moves to `closed`.
11. `lead` (when `design-size` or `result-size` settles `split`) → opens child `outcome` cases (`SplitPart`, bounded by `max-split-parts`), marks `SplitDone`, and closes once all child outcomes close (or abandons with `AbandonParts`).

#### `proof` ([reading.ts](modules/protocols/lib/reading.ts))

Opened automatically when `lead` gives `Go` on an outcome.

1. `verifier` → reads only the order (`blind` view) and records verification scenario refs (`ProofWritten`) → ends in `written`, unblocking the outcome's `Result`.

#### `reading` ([reading.ts](modules/protocols/lib/reading.ts))

One blind evaluation of a design or build result, assigned to `architect`, `verifier`, or `reviewer`.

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
