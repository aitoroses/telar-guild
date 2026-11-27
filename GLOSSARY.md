# Glossary

The words of guild, an installation of telar. telar's own words (case, protocol, step, bound, role, debt, answer, message, seat, view, effect, check, action, class, revert, release, world, trail, version, schema, migration, adoption, and std's verdict, reading and plan) are defined in [telar's GLOSSARY.md](https://github.com/aitoroses/telar/blob/main/GLOSSARY.md) and are not redefined here. Each term cites the dated decision that approved it. Decisions numbered "decision N" are on [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29); the ADRs under [docs/adr/](docs/adr/) give their reasons. A term with no decision of the User's is marked proposed.

## The system

**guild**:
An installation of telar that encodes a way of working for building and shipping software with agents, agnostic of any team (Aitor, 2026-11-27, decisions 2 and 3; [ADR 0002](docs/adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)). guild is its name, not a word of telar.
_Avoid_: operator (its predecessor), factory.

**Configuration**:
One team's areas, projects, seating, accounts, machines and preferences, kept in its own `telar-guild-config` repo, typed and validated by guild at start (Aitor, 2026-11-27, decision 2; [ADR 0002](docs/adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)).
_Avoid_: settings file, roster.

**User**:
The person guild works for. Only the chief of staff faces the User, and the User alone authorizes the reserved classes (Aitor, 2026-11-27, decision 6; [telar-proto#3](https://github.com/aitoroses/telar-proto/issues/3) makes User an installation word).
_Avoid_: owner, operator.

**Reserved classes**:
The four classes only the User authorizes: money, credentials, messages to people, and what cannot be undone. No seat decides them in the User's name (Aitor, 2026-11-27, decisions 6 and 37; [ADR 0004](docs/adr/0004-seven-roles-and-the-hubs-four-jobs-go-to-four-places.md)).

## Roles and seating

**Chief of staff**:
The one role that faces the User. It holds the User's conversations and, when the User is away, decides in the User's name outside the reserved classes (Aitor, 2026-11-27, decision 6; [ADR 0004](docs/adr/0004-seven-roles-and-the-hubs-four-jobs-go-to-four-places.md)).
_Avoid_: hub, conductor, operator, topic.

**Lead**:
The role that answers for a project's outcomes reaching production (Aitor, 2026-11-27, decisions 6 and 8).
_Avoid_: team lead, lane.

**Builder**:
The role that builds an outcome's change (Aitor, 2026-11-27, decision 6).

**Verifier**:
The role that writes an outcome's proof from the order, not from the code, and runs it (Aitor, 2026-11-27, decisions 6 and 19).

**Reviewer**:
The role that tries to break an outcome's result and checks that every test is justified (Aitor, 2026-11-27, decisions 6, 19 and 46).

**Architect**:
The role that answers for a codebase's health: it reads each outcome's design and shape, runs health rounds and proposes gardening (Aitor, 2026-11-27, decisions 6, 10 and 12).

**Maintainer**:
The role that improves guild itself, through measured and tried changes adopted under its own class (Aitor, 2026-11-27, decisions 6, 37 and 38; [ADR 0023](docs/adr/0023-the-maintainer-adopts-one-tried-change-at-a-time-and-reports-after.md)).

**Seating**:
Which model and effort sit in each role, kept in the configuration apart from the rules (Aitor, 2026-11-27, decision 7; [ADR 0005](docs/adr/0005-seating-and-account-pools-replace-the-roster.md)). telar's roster part of a version is where seating lands.
_Avoid_: roster (in guild's prose), assignment.

**Account pool**:
The accounts of one provider, with their caps and constraints, from which the machine's priority role leases an account to a seat (Aitor, 2026-11-27, decision 7; [ADR 0005](docs/adr/0005-seating-and-account-pools-replace-the-roster.md)).

**Priority role**:
The machine's role that decides which seat gets a scarce account or slot, and moves a seat's account when its quota runs out (Aitor, 2026-11-27, decision 7; [telar-proto#14](https://github.com/aitoroses/telar-proto/issues/14)).

**Jev**:
A decision-engine plugin of guild's world that sits as a seat on a ladder. It is not a role, and telar does not know it (Aitor, 2026-11-27, decision 24; [ADR 0018](docs/adr/0018-every-need-is-a-check-a-judgment-or-an-authorization.md)).

## Work

**Project**:
A file in the configuration that names its repos, done-when, limits, production readiness, area and the protocols its work may use. Its work is outcomes run by its lead (Aitor, 2026-11-27, decisions 8 and 42; [ADR 0006](docs/adr/0006-a-project-is-a-configuration-file-built-from-composable-kinds.md)).
_Avoid_: card, lane, workstream.

**Repo**:
A first-class part of a project, with its own ideal, recipes, CI and production check. A project has one or more (Aitor, 2026-11-27, decision 40; [ADR 0007](docs/adr/0007-a-repo-is-first-class-and-settings-resolve-by-specificity.md)).

**Area**:
A field and a configuration folder that groups projects, shown as a section in a client. It adds no roles (Aitor, 2026-11-27, decision 8).
_Avoid_: hub, domain.

**Project kind**:
A composable preset for projects. A project is its kinds plus overrides (Aitor, 2026-11-27, decision 41; [ADR 0006](docs/adr/0006-a-project-is-a-configuration-file-built-from-composable-kinds.md)).
_Avoid_: template, type.

**Specificity**:
The order in which a setting resolves: repo, then project, then area, then guild's default (Aitor, 2026-11-27, decision 44; [ADR 0007](docs/adr/0007-a-repo-is-first-class-and-settings-resolve-by-specificity.md)).

**Conversation**:
A case on the `conversation` protocol in which the User and the chief of staff talk about one subject, person or ritual, with a done-when. It cannot close while its children are open (Aitor, 2026-11-27, decision 9; [ADR 0008](docs/adr/0008-the-user-talks-to-guild-through-conversations-with-the-chief-of-staff.md)).
_Avoid_: topic, thread, chat.

**Ritual**:
A recurring conversation, such as a weekly review, kept as a series of cases each following the last (Aitor, 2026-11-27, decision 9).
_Avoid_: recurring topic, cron.

**Outcome**:
A case on the `outcome` protocol: one change from its order to seen in production and closed (Aitor, 2026-11-27, decisions 8 and 19; [ADR 0009](docs/adr/0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md)).
_Avoid_: card, task, ticket, lane.

**Order**:
The message that opens an outcome. Its template asks what the change removes or simplifies with the same weight as its tests (Aitor, 2026-11-27, decisions 9, 19 and 46).

**Proof**:
The check that an outcome does what its order asks, written by the verifier from the order beside the build (Aitor, 2026-11-27, decision 19).
_Avoid_: test plan.

**Released**:
The state of an outcome after its merge, before it is seen in production (Aitor, 2026-11-27, decisions 19 and 22).

**Seen**:
The state of an outcome whose change was observed in production, by the project's production check or by a judgment with evidence (Aitor, 2026-11-27, decisions 19 and 22; [ADR 0011](docs/adr/0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md)).
_Avoid_: done, deployed.

**Production check**:
A program that observes a repo's change in production: a version or health endpoint, or a log query (Aitor, 2026-11-27, decision 22).

**Production-ready**:
Said of a project that can reach seen: at least one of its repos has a live production check (Aitor, 2026-11-27, decision 22; repo rule by the maintainer, [ADR 0043](docs/adr/0043-a-project-is-production-ready-when-one-of-its-repos-has-a-production-check.md)).

**Triage**:
The choice, among the protocols a project allows, of the one a piece of work follows (Aitor, 2026-11-27, decision 42).

## Needs and judgment

**Need**:
What must hold for a step to move. Every need is one of three kinds: a check, an answer of a declared shape such as a judgment, or an authorization by a class (Aitor, 2026-11-27, decisions 23 and 29; [ADR 0018](docs/adr/0018-every-need-is-a-check-a-judgment-or-an-authorization.md)).
_Avoid_: gate, condition, requirement.

**Judgment**:
A need answered by a closed question: one option from a fixed list, given by the seats of a ladder. Every answer is a fact (Aitor, 2026-11-27, decisions 23 and 28).
_Avoid_: verdict (telar's std word for a fixed answer set), opinion.

**Question**:
The versioned template of a judgment, with a one-line description of each option (Aitor, 2026-11-27, decision 25).
_Avoid_: prompt.

**Ladder**:
The seats that may answer a question, in order from the cheapest, and the policy between them. std's default climbs when an answer's confidence is under a threshold (Aitor, 2026-11-27, decisions 23, 25 and 28; [ADR 0019](docs/adr/0019-ladders-start-conservative-and-calibrate-on-guilds-own-corrections.md)).
_Avoid_: escalation chain, cascade.

**Reaction**:
A case that a world event, a schedule or a query condition starts, and that classifies the trigger with a judgment and routes it, with a dedupe key and a bound (Aitor, 2026-11-27, decisions 30 and 31; [ADR 0017](docs/adr/0017-alerts-and-automations-are-reactions.md)).
_Avoid_: hook, trigger (for the case itself).

**Automation**:
A file of guild or of a configuration that uses the reaction protocol, or its own, to start work on its own (Aitor, 2026-11-27, decision 31).
_Avoid_: bot, job.

**Alert**:
A query, a condition, a cadence and an owning role. When it fires it opens one case for that role, and no second one while that is open (Aitor, 2026-11-27, decision 16; [ADR 0017](docs/adr/0017-alerts-and-automations-are-reactions.md)).
_Avoid_: notification (that is what reaches the User).

**Source**:
A world plugin that turns the events of an outside system, such as CI, a code host, chat or a clock, into typed facts at the boundary (Aitor, 2026-11-27, decision 32).

## Messages

**Brief**:
The shape of every text a person reads: headline, context, the ask, options each with its consequence, a recommendation with its reason, evidence as typed refs, and urgency (Aitor, 2026-11-27, decision 60; [ADR 0029](docs/adr/0029-every-text-a-person-reads-is-a-brief.md)). Defined in telar's std.
_Avoid_: summary, notice, update.

**Typed ref**:
A reference to a case, pull request, run or other thing by kind and id, shown by renderers as a titled link. The only way an id appears in a text (Aitor, 2026-11-27, decision 60).
_Avoid_: bare id, link.

**Ack**:
What a message kind asks of its receiver once it arrives: none, read, an answer of shape `Ack` (understood, will-do, or cannot with a reason), or a shape of its own, with a deadline and a policy for a miss (Aitor, 2026-11-27, decision 65; [ADR 0031](docs/adr/0031-each-message-kind-declares-its-ack.md)).
_Avoid_: receipt, callback.

**Notification**:
A push to the User about something that blocks on the User: a question work depends on, or an approval (Aitor, 2026-11-27, decision 52; [ADR 0026](docs/adr/0026-notifications-go-out-only-for-what-blocks.md)).
_Avoid_: notice, ping, wake.

## Health and the garden

**Ideal**:
What a codebase should be, kept in its repo as `docs/ideal.md` with one check per measurable sentence. An area's ideal lives in the configuration (Aitor, 2026-11-27, decision 10; [ADR 0012](docs/adr/0012-each-repo-keeps-its-ideal-and-nothing-measured-may-get-worse.md)).
_Avoid_: standards, guidelines.

**Health**:
How far a codebase is from its ideal, measured by a `health` case: a small round after each closed outcome and a full round weekly, answered by the architect with a reading (Aitor, 2026-11-27, decision 10).
_Avoid_: health file (it is a view).

**Garden**:
The shape of a repo's code as a measured, tended whole: its growth, pruning, structure and navigation, each with a target (Aitor, 2026-11-27, decision 45; [ADR 0013](docs/adr/0013-the-garden-is-a-measured-loop-of-bounded-proposals.md)).

**Gardening**:
Small outcomes, apart from product outcomes, that the health round proposes, ranks by a judgment and sends to the lead as bounded debts (Aitor, 2026-11-27, decisions 12, 39 and 47).
_Avoid_: cleanup, refactoring sprint.

**Prune**:
To remove or simplify code. Every outcome's design states what it prunes, and closing prunes one thing (Aitor, 2026-11-27, decision 46).

## Data

**Fact**:
One typed entry of the trail, with its provenance (Aitor, 2026-11-27, decisions 14 and 36).
_Avoid_: event, log line, record.

**Provenance**:
The source, the external ref and the method of a fact or measure (Aitor, 2026-11-27, decision 36; [ADR 0016](docs/adr/0016-facts-carry-provenance-and-external-tables-are-joined-not-copied.md)).

**External table**:
Data a source plugin declares and reads from outside the trail, joined by queries on demand rather than copied in (Aitor, 2026-11-27, decision 36).

**Measure**:
One long-format row: a name, a value and the fixed dimensions case, project, repo, role, seat, model, account and spec version. A measure a repo does not produce is n/a, never zero (Aitor, 2026-11-27, decisions 15, 40 and 41; [ADR 0015](docs/adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md)).
_Avoid_: metric, stat.

**Measure catalog**:
The declaration of each measure's name, unit, kind (counter, gauge or duration) and valid aggregations (Aitor, 2026-11-27, decision 15).

**Query**:
A named, versioned SQL query over the trail whose rows are typed by a schema (Aitor, 2026-11-27, decisions 14 and 27; [ADR 0014](docs/adr/0014-the-trail-is-the-one-truth-and-queries-are-plain-sql-with-effect-schema.md)).

**Chart view**:
A query plus a chart kind, kept as a file, that clients render (Aitor, 2026-11-27, decision 17, where it is called a view). Proposed name: "chart view" keeps it apart from telar's view, what a seat sees.
_Avoid_: view (alone), report.

**Vital signs**:
The named queries that say whether guild pays for itself, one family per goal: works, converges, arrives and costs little (Aitor, 2026-11-27, decision 34; [ADR 0021](docs/adr/0021-vital-signs-are-named-queries-one-family-per-goal.md)).
_Avoid_: KPIs, health (that is a codebase's).

**Target**:
A value a measure is steered toward (Aitor, 2026-11-27, decisions 34 and 45).

**Correction**:
A fact recording that the User reopened, declined, overrode or said "not like this" to something, classified by what it corrects (Aitor, 2026-11-27, decision 35; [ADR 0022](docs/adr/0022-corrections-are-classified-facts.md)).
_Avoid_: feedback, feedback memory.

**Round**:
The maintainer's improvement cycle: measure, listen, diagnose, propose one change as a candidate version, try it by replay, adopt or reject it, and prune one thing. Full weekly, small when an alert fires (Aitor, 2026-11-27, decision 38).

**Workspace**:
The folder of one case's working files, such as its drafts, released with its case (Aitor, 2026-11-27, decisions 77 and 78; [ADR 0035](docs/adr/0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md)).
_Avoid_: scratch.

**Blob**:
A file a case produced, stored under its content hash and referenced by facts (Aitor, 2026-11-27, decision 79; [ADR 0036](docs/adr/0036-what-a-case-produces-is-stored-by-content.md)).
_Avoid_: attachment, artifact.

## The desk

**Desk**:
guild's interface for the User: one client of telar's single protocol, sitting in the User's seat, where everything done is an answer to a debt or the opening of a case (Aitor, 2026-11-27, decisions 49 and 50; [ADR 0024](docs/adr/0024-the-desk-is-one-client-of-the-single-protocol.md)).
_Avoid_: dashboard (one of its panels), app.

**Panel**:
A plugin that describes what a client shows, as a serializable tree of pieces, and runs in the installation with the seat's view (Aitor, 2026-11-27, decisions 51, 54 and 55; [ADR 0025](docs/adr/0025-panels-describe-and-clients-render.md)).
_Avoid_: widget, page.

**Piece**:
One element of the closed vocabulary panels are written in, with its own schema (Aitor, 2026-11-27, decision 54).
_Avoid_: component (that is a renderer's).

**Renderer**:
A client's map from each piece to the component that draws it (Aitor, 2026-11-27, decision 54).

**Pilot**:
The move of one real project to guild whole, with a way back, compared with its own earlier numbers (Aitor, 2026-11-27, decisions 74(b) and 76; [ADR 0034](docs/adr/0034-migration-is-a-pilot-not-a-process-shadow.md)).
_Avoid_: shadow, migration (telar's word for moving open cases).

## Retired words

hub, notice, callback, tell and wake (Aitor, 2026-11-27, decision 6); card and lane (decision 8); roster for guild's seating (decision 7). Use the terms above instead.
