# telar-guild

guild is an installation of telar: roles, protocols, message kinds, judgments, reactions, queries, panels and project kinds, agnostic of any team. It is a specification. telar loads it and runs it, and telar holds every command ([telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md), [ADR 0064](docs/adr/0064-guild-declares-a-specification-for-telar.md)). A team writes only its `telar.config.ts`, in its own private repo ([ADR 0062](docs/adr/0062-the-team-configuration-has-a-private-home.md)). Write behaviour as protocols, schemas and fills that telar runs. `just thin` ratchets guild's own runtime code down.

## Start here

Use the tools in [mise.toml](mise.toml). Run `pnpm install --frozen-lockfile`, then `just test --plan` to see which suites a change selects. [Source layout](README.md#source-layout) maps the installation and its checks. The first run needs `gh` access to the [pinned Telar release](telar-pin.json). For a stale generated reference, run the generator named in the error. Report the failing command and evidence if a prerequisite is missing.

**Could a team with an unfamiliar toolchain use this instruction unchanged?** Keep role duties and delivery guarantees in Guild. Put project procedures in the repository that owns them. Prefer a check that contributors can run. When it covers a rule, remove the redundant prompt text. Keep a short pointer where judgment is still needed. Apply [ADR 0132](docs/adr/0132-repositories-own-their-working-instructions.md) to Guild itself.

**Retro improves the decisions agents make. Garden reduces the decisions agents need to make.** When changing these roles, keep both investigations independent. See [ADR 0143](docs/adr/0143-retro-and-garden.md).

## The truth

Decisions decide, and everything else derives from them. Before you design, write a ticket, or call a question open, search these, newest first:

- [docs/adr/](docs/adr/) here and [telar's docs/adr/](https://github.com/aitoroses/telar/tree/main/docs/adr).
- The open spec issues in this repo and in telar: what is being built and its done-when.

A User decision that lives anywhere else is written into an ADR before work relies on it.

## How work arrives

A spec issue, written with `to-spec` and approved by the User, is the input. Its tickets are outcomes in the installation's trail (`doneWhen`, `after`), shaped with `to-tickets`; no issue per ticket. PRs write `Refs #N`; the chief of staff closes the spec when its last outcome closes. GitHub text names no machine ([ADR 0115](docs/adr/0115-work-arrives-as-a-spec-issue-and-outcomes-are-its-tickets.md)). Where the skills publish: [docs/agents/](docs/agents/).

Preserve the order's acceptance criteria through design and review. For Go, record
why this scope is sufficient and what cheaper alternative you considered. Tie a
blocking finding to an existing obligation and demonstrate impact. Consult
[ADR 0139](docs/adr/0139-preserve-acceptance-and-budget-across-attempts.md) before extending a delivery.

## When to read what

- **A protocol, a message kind, a need or the data model:** read [GLOSSARY.md](GLOSSARY.md), [telar's glossary](https://github.com/aitoroses/telar/blob/main/GLOSSARY.md) and [docs/adr/](docs/adr/).
- **Anything a team writes or runs:** read [telar ADR 0042](https://github.com/aitoroses/telar/blob/main/docs/adr/0042-a-team-writes-telar-config-ts-and-telar-locks-and-homes-the-installation.md) and [0043](https://github.com/aitoroses/telar/blob/main/docs/adr/0043-the-cli-has-one-verb-per-act-and-takes-its-context-from-the-configuration.md). guild adds no command of its own.
- **Working as a guild seat:** read [skills/guild/SKILL.md](skills/guild/SKILL.md).

## Rules

- Clean room: nothing from operator enters this repo except as distilled evidence. Prototypes stay on `prototype/*` branches and never merge ([ADR](docs/adr/0001-guild-is-rebuilt-from-its-spec-in-a-clean-room.md)).
- This repo names no person, company, account or machine. A team's settings go in its configuration ([ADR](docs/adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)).
- Every behavior is proved by a scenario in `telar.scenario/1` form, written with the scenario templates or builder, starting from a configuration and linked to its user story ([ADR](docs/adr/0033-every-scenario-starts-from-a-configuration.md), [ADR](docs/adr/0042-every-user-story-has-a-scenario-gated-by-milestone.md)).
- At the 60 s notice, [diagnose the slow check](docs/how-to/diagnose-a-slow-check.md) and show a same-scope improvement without dropping checks ([ADR 0140](docs/adr/0140-report-slow-checks-on-the-command-that-runs-them.md)).
- A passing vitest test that takes more than half its timeout fails the run. Shorten it or split it at its checkpoints, and never raise its timeout.
- Tests drive time and events explicitly; `just lint` (`lint/check-test-time.ts`) refuses new real-time waits and elapsed-time assertions and fails any baselined offender once its enclosing test or helper block is touched. Use `vi.useFakeTimers()` (`vi.advanceTimersByTime()` / `vi.setSystemTime()`), an injected `nowMs` clock, scenario `.clock({ advanceMs })`, Effect `TestClock.adjust(...)`, or explicit stdout/exit/file-barrier synchronization instead.
- Scenarios run in the pinned `telar` binary. Never re-implement a telar check in TypeScript ([ADR](docs/adr/0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)).
- A message kind is an Effect Schema plus a logic-less template. Data goes in fields, never in the prose ([ADR](docs/adr/0003-each-message-kind-is-a-schema-and-a-logic-less-template.md)). A text a person reads is a Brief, and ids appear only as typed refs ([ADR](docs/adr/0029-every-text-a-person-reads-is-a-brief.md)).
- Nobody writes state by hand. State is the trail or a view of it, and drafts live in their case's workspace ([ADR](docs/adr/0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md)).
- A query is plain SQL plus an Effect Schema for its row, tested on a trail a scenario produced ([ADR](docs/adr/0014-the-trail-is-the-one-truth-and-queries-are-plain-sql-with-effect-schema.md)).
- A configuration is admitted only through `admitGuildConfig` ([ADR](docs/adr/0050-a-configuration-is-admitted-through-one-path.md)).
- CI and scripts follow the code's organization and checks ([ADR](docs/adr/0040-ci-and-scripts-follow-the-codes-organization.md)).
- Every change deletes what it replaces in the same PR; a second way to do one thing is a defect, also in tooling: a new check is a step inside an existing just recipe, never a new recipe (User 2026-11-29; project-defaults; [ADR](docs/adr/0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
- No builder starts without the architect's design and the lead's go ([ADR](docs/adr/0047-no-builder-starts-without-a-reviewed-design.md), [ADR](docs/adr/0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md)).
- A decision that is hard to reverse, would surprise a reader, or was a real trade-off gets an ADR in `docs/adr/`. A new term goes in `GLOSSARY.md` with the User's dated decision, or marked proposed ([ADR](docs/adr/0038-the-architecture-lives-in-the-repos-as-a-glossary-and-adrs.md)).
- An outsider (the User, the maintainer) reaches a role with a `word` sent by `telar send`, never a stored thread id ([ADR](docs/adr/0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md)).
- Background work a seat started outlives the seat's turn and wakes it: the runner stops a thread only at `end`, and never rotates a seat that ended its turn owing ([ADR](docs/adr/0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md)).
- telar and guild releases are installed with `telar upgrade` and `telar update` only ([ADR](docs/adr/0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md)).
- A claim carries its evidence: the command and what it showed. The reviewer and the lead judge it ([ADR](docs/adr/0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md)).
- Never build ad-hoc external wrapper CLIs to work around missing `telar` ergonomics; propose the generic seam in `telar` instead so the single `telar` CLI stays cohesive for both humans and agents. For documentation changes or audits, follow the `perfect-docs` skill.

| Rule                                                                                                                                                                              | Enforced by                                          | Decision                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Workflows use only GITHUB_TOKEN; a PR a workflow opens gets CI by workflow_dispatch; releases go through the shared release workflow (telar's `.github/workflows/release-pr.yml`) | `just lint`: the pinned telar's `scripts/ci-lint.sh` | User 2026-12-07, [ADR](docs/adr/0099-guild-releases-through-telars-shared-release-workflow.md) |

## Repository rules

- Before writing Effect code, read `node_modules/effect/AGENTS.md` and import Effect via subpaths (for example `effect/Effect`). Effect 4 with subpath imports is the code's convention ([ADR](docs/adr/0040-ci-and-scripts-follow-the-codes-organization.md)).

The two rules below come from the repository's setup, not from an ADR:

- Run `just check` before every review ([setup](https://github.com/aitoroses/telar-guild/issues/2)). If it runs in the background, [collect its exit status from the original job](docs/how-to/diagnose-a-slow-check.md#1-read-the-plan-and-the-timing-lines).
- Never an agent as co-author (setup: the clean-room start, [33b7450](https://github.com/aitoroses/telar-guild/commit/33b7450)).
