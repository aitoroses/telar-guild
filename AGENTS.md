# telar-guild

An installation of telar: roles, protocols, message kinds, judgments, reactions, queries, panels and project kinds, agnostic of any team. A team's areas, projects, seating and accounts live in its `telar-guild-config` ([ADR](docs/adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)).

## When to read what

- Before designing or changing a protocol, a message kind, a need or the data model: read [GLOSSARY.md](GLOSSARY.md), [telar's glossary](https://github.com/aitoroses/telar/blob/main/GLOSSARY.md) and [docs/adr/](docs/adr/). Names in code use the glossary's terms.
- Before building: read the spec, [telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1). Its implementation decisions link their ADRs.

## Rules

- Clean room: nothing from operator enters this repo except as distilled evidence. Prototypes stay on `prototype/*` branches and never merge ([ADR](docs/adr/0001-guild-is-rebuilt-from-its-spec-in-a-clean-room.md)).
- This repo names no person, company, account or machine. A team's settings go in its configuration ([ADR](docs/adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)).
- Every behavior is proved by a scenario in `telar.scenario/1` form, written with the scenario templates or builder, starting from a configuration and linked to its user story ([ADR](docs/adr/0033-every-scenario-starts-from-a-configuration.md), [ADR](docs/adr/0042-every-user-story-has-a-scenario-gated-by-milestone.md)).
- Scenarios run in the pinned `telar` binary. Never re-implement a telar check in TypeScript ([ADR](docs/adr/0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)).
- A message kind is an Effect Schema plus a logic-less template. Data goes in fields, never in the prose ([ADR](docs/adr/0003-each-message-kind-is-a-schema-and-a-logic-less-template.md)). A text a person reads is a Brief, and ids appear only as typed refs ([ADR](docs/adr/0029-every-text-a-person-reads-is-a-brief.md)).
- Nobody writes state by hand. State is the trail or a view of it, and drafts live in their case's workspace ([ADR](docs/adr/0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md)).
- A query is plain SQL plus an Effect Schema for its row, tested on a trail a scenario produced ([ADR](docs/adr/0014-the-trail-is-the-one-truth-and-queries-are-plain-sql-with-effect-schema.md)).
- A configuration is admitted only through `admitGuildConfig` ([ADR](docs/adr/0050-a-configuration-is-admitted-through-one-path.md)).
- CI and scripts follow the code's organization and checks ([ADR](docs/adr/0040-ci-and-scripts-follow-the-codes-organization.md)).
- Every change deletes what it replaces in the same PR; a second way to do one thing is a defect, also in tooling: a new check is a step inside an existing just recipe, never a new recipe (User 2026-11-29; project-defaults; [ADR](docs/adr/0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
- No builder starts without a reviewed design ([ADR](docs/adr/0047-no-builder-starts-without-a-reviewed-design.md)).
- A decision that is hard to reverse, would surprise a reader, or was a real trade-off gets an ADR in `docs/adr/`. A new term goes in `GLOSSARY.md` with the User's dated decision, or marked proposed ([ADR](docs/adr/0038-the-architecture-lives-in-the-repos-as-a-glossary-and-adrs.md)).

## Repository rules

- Before writing Effect code, read `node_modules/effect/AGENTS.md` and import Effect via subpaths (for example `effect/Effect`). Effect 4 with subpath imports is the code's convention ([ADR](docs/adr/0040-ci-and-scripts-follow-the-codes-organization.md)).

The two rules below come from the repository's setup, not from an ADR:

- Run `just check` before every review (setup: [telar-guild#2](https://github.com/aitoroses/telar-guild/issues/2)).
- Never an agent as co-author (setup: the clean-room start, [33b7450](https://github.com/aitoroses/telar-guild/commit/33b7450)).
