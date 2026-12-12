# Needs and messages

Steps in [conversations and outcomes](work-and-roles.md#conversations-and-topics) do not advance on trust alone. Every transition states what must hold, who may authorize it, and how messages cross between seats and the User.

## Needs and authorization classes

Ad-hoc checklists fail when an agent skips CI or takes an irreversible action without asking the User. Rules must be checked by the engine before a step moves.

A **need** is what must hold for a protocol step to move. Every need has one of three kinds:

1. A **check** observed from the world (such as `result.prod-size`, `ci.green`, `github.merged`, `release.published`, `production.seen`, or `health.no-regression`).
2. An **answer** of a declared typed schema submitted by an eligible role.
3. An **authorization** by a named class.

guild defines nine authorization classes:

- `decide-as-user`: authorized directly for `chief-of-staff` and `user`. The chief of staff decides ordinary matters directly without waiting on the User ([ADR 0117](../adr/0117-the-user-seat-owes-nothing-and-the-chief-of-staff-answers-for-the-user.md)).
- **Reserved classes** (`money`, `credentials`, `people`, `irreversible`): authorized only by `user`, and delegated with evidence (`delegatedWithEvidence`) to `chief-of-staff` when `decisions/*/evidence` cites a `user-message` typed ref. The engine refuses any reserved-class answer from `chief-of-staff` without a `user-message` reference (`MISSING_AUTHORIZATION_EVIDENCE`), and records User attribution and the message link on the trail when admitted.
- The `approve-improvement` class lets the chief of staff accept a proposal with a `user-message` ref to the User's approval. The [improvement policy](../reference/config.md#retro-and-garden) can delegate reversible hygiene separately.
- Operational classes include _work_ (`user`, `chief-of-staff`, `lead`), `go` (`lead`, `user`), `merge` (`lead`, `user`), and `accept-regression` (`lead`, `user`).

Typed needs, direct non-reserved authority, and evidence-gated reserved classes keep routine delivery moving while guaranteeing that high-risk acts carry explicit User approval without leaving debts on the `user` seat.

### Advisory checks and gate promotion

Introducing a new check straight as a blocker turns any observer bug or misconfigured check into an immediate outage.

Every new guild check starts **advisory**: telar observes it and records its verdicts on the trail, including failures, without blocking the guarded step or the case ([ADR 0116](../adr/0116-every-new-guild-gate-starts-advisory.md)). All guild protocol checks go through one helper (`guildCheck`), which defaults any unlisted check to advisory. Among guild-authored checks, only checks registered in `PROMOTED_GUILD_CHECKS` gate steps; the eleven guild checks established before this rule remain gating as grandfathered entries. Five engine-synthesized `telar/std` checks (`clarity.policy`, `design-size.policy`, `seen.policy`, `guild.compare-number`, and `guild.compare-string`) also gate steps and are tracked separately under `stdGating` in `lint/gate-baseline.json`.

Promotion happens in two steps: first the decision on the trail, then the rollout PR. Once an advisory check has real passing runs, `user` or `chief-of-staff` submits `ProposeGatePromotion` on a root conversation to open a `gate-promotion` child case for the project's `architect`. The `architect` answers `Promote` with a recorded [decision](work-and-roles.md#decisions) carrying at least one `case`-kind evidence reference (empty or non-`case` evidence is refused at admission), or `KeepAdvisory` with the reason it stays advisory. Answering `Promote` records the decision only; the check stays advisory until a follow-up PR adds the check (citing the `gate-promotion` case, recorded decision, and matching `case`-kind evidence) to `PROMOTED_GUILD_CHECKS` and `lint/gate-baseline.json`, rebuilds the installation bundle, and ships the updated specification.

`just lint` (`lint/check-gates.ts`) enforces single-helper usage, advisory-first starts, non-growing `grandfathered` and `stdGating` sets, and matching `case`-kind promotion metadata between the registry and baseline. Because CI has no live trail, CI does not verify that the cited cases passed; the project `architect` and the promotion PR reviewer judge that from the trail evidence.

## Judgments, questions, and ladders

Some calls cannot be checked by a script, such as whether an ask is clear or whether a large change should split. Escalating every such call to the User stalls the team.

A **judgment** is an answer of a closed shape: one option from a fixed list. It is a kind of answer, not a fourth kind of need. Each judgment asks a versioned **question** and runs along a cost-ordered **ladder** of seats.

guild ships three judgments and their override protocols:

- `clarity`: checks whether an ask for the User is clear (`yes` or `missing`). Its ladder runs `reviewer` (`cheap`, threshold `0.9`) then `reviewer` (`strong`).
- `design-size`: decides with evidence citing a merged PR of the same kind and its real production lines whether a design above the size limit stays `one` or must `split` ([ADR 0110](../adr/0110-pr-size-is-observed-on-the-real-production-diff-before-reading.md)).
- `seen`: judges with evidence whether a change arrived in production (`yes` or `no`).

`design-size` and `seen` share one ladder: `reviewer` (`cheap`, threshold `0.9`), `reviewer` (`strong`, threshold `0.8`), then `chief-of-staff` (`chief`). When a rung's confidence meets its threshold, the judgment settles. Otherwise it climbs to the next rung. A higher rung can open an override case to correct a settled judgment.

<details>
<summary>Plugging in a decision engine with Jev</summary>

**Jev** is a decision-engine plugin in guild's world that can sit as a seat on a ladder. It is not a role in the core specification, and guild's protocols do not know about it.

</details>

Ladders reserve expensive models and the User's attention for uncertain calls.

## Briefs, typed refs, and acks

Long prose dumps with raw IDs force the User to hunt for context and obscure what decision is being asked. Unacknowledged messages also vanish silently when a seat misses them.

guild enforces three rules on messages:

- Every text a person reads is a **Brief**: headline, context, the ask, options with consequences, a recommendation with its reason, evidence, and urgency. Before an `ask-brief` is delivered, `clarity` checks it; a `yes` judgment emits `ask-brief` to `chief-of-staff` (who brings it to the User and records the answer), and a `missing` judgment emits `brief-returned` back to `chief-of-staff`. The send hook (`hook:guild.send`) refuses any `ask-brief` or direct message to `user` that bypasses the clarity step.
- A **typed ref** (`{ kind, id, title }`) is the only way an ID appears in person-facing text. Renderers turn it into a titled link, and guild's send hook (`hook:guild.send`, dispatched through [`call`](../reference/exports.md#call)) rejects bare IDs.
- Each message kind declares an **ack** policy (`none`, `read`, or a typed `answer`) with a `within` deadline and an `onMiss` handler. `ask-brief` is delivered to `chief-of-staff` and requires a `read` ack within four hours — paid by `chief-of-staff`, including when the ask was already decided elsewhere, so the `user` seat never holds an ack debt. `brief-returned` requires an `ack` answer within one hour, and a [`word`](../how-to/configure-your-team.md#send-a-word-to-a-role) from an outsider has ack `none`. Missing a deadline opens a `missed-ack` case for `chief-of-staff`.
- A **notification** goes out to the User through a channel plugin only for something that blocks on the User, such as a reserved-class approval brought by `chief-of-staff`.

<details>
<summary>Threat model for guild checks</summary>

guild's **threat model** protects against honest mistakes in guild and team configuration, such as bare IDs or missing fields. It does not defend against code written to bypass checks.

</details>

Structured Briefs, typed refs, and acks keep human communication brief and auditable.

## Reactions, alerts, and sources

Waiting for a person to spot every CI failure, schedule, or query condition defeats autonomous operation. Uncontrolled background loops open duplicate work.

guild models self-starting work with four concepts:

- A **source** is a world plugin with granted powers that turns outside system activity (such as CI, GitHub, chat, or cron) into typed facts at the boundary.
- A **reaction** is a bounded protocol for work that starts on its own: trigger, judgment, and route, with a dedupe key.
- An **automation** uses the reaction protocol, or a protocol of its own, to start work automatically.
- An **alert** pairs a query, a condition, a cadence, and an owning role. When it fires, it opens at most one case for that role while that case remains open.

Needs, judgments, messages, and reactions define how cases move. Next, [Configuration and seating](configuration-and-seating.md) shows how a team configures presets, openings, runners, accounts, and workspaces in `telar.config.ts`.
