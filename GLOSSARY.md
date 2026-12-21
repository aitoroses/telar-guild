# Glossary

The words of guild, an installation of telar. telar's own words (case, protocol, step, bound, role, debt, answer, message, seat, view, effect, check, action, class, revert, release, world, trail, version, schema, migration, adoption, and std's verdict, reading and plan) are defined in [telar's GLOSSARY.md](https://github.com/aitoroses/telar/blob/main/GLOSSARY.md) and are not redefined here. Each term cites the dated decision that approved it. "Decision N" is a decision on the User's design record, and the ADRs under [docs/adr/](docs/adr/) give the reasons. A term with no decision of the User's is marked proposed.

## The system

**guild**:
An installation of telar that encodes a way of working for building and shipping software with agents, agnostic of any team (the User, 2026-11-27, decisions 2 and 3; [ADR 0002](docs/adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)). guild is its name, not a word of telar.
_Avoid_: operator (its predecessor), factory.

**Configuration**:
One team's areas, projects, seating, accounts, machines and preferences, kept in a person's Home Repo as `telar.config.ts`, typed and validated by guild at start (the User, 2026-11-27, decision 2; [ADR 0002](docs/adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md); the User, 2026-11-30, [ADR 0076](docs/adr/0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md)).
_Avoid_: settings file.

**Opening**:
A conversation `{ area, title, question }` or an outcome `{ project, title, doneWhen, subtraction }` that a team lists in its configuration's `initialCases`. Admission refuses one whose area or project the configuration does not declare, and `telar host` opens each once, keyed by its content. Proposed: the architect's, 2026-11-30, not yet decided by the User.
_Avoid_: initial case (telar's input it becomes), seed.

**User**:
The person guild works for. The User talks to guild through conversations with the chief of staff, answers what blocks on the User, and alone authorizes the reserved classes (the User, 2026-11-27, decisions 6 and 9; the User's design record makes User an installation word).
_Avoid_: owner, operator.

**Reserved classes**:
The four classes only the User authorizes: money, credentials, messages to people, and what cannot be undone. No seat decides them in the User's name (the User, 2026-11-27, decisions 6 and 37; [ADR 0004](docs/adr/0004-seven-roles-and-the-hubs-four-jobs-go-to-four-places.md)).
_Avoid_: protected actions, admin actions.

## Roles and seating

**Chief of staff**:
The role whose seat is the one conversational seat facing the User. It answers the debts of the User's conversations, decides non-reserved classes directly, records reserved-class decisions with a `user-message` evidence ref, and pays every `ask-brief` read acknowledgement (the User, 2026-11-27, decision 6; [ADR 0004](docs/adr/0004-seven-roles-and-the-hubs-four-jobs-go-to-four-places.md); amended by [ADR 0117](docs/adr/0117-the-user-seat-owes-nothing-and-the-chief-of-staff-answers-for-the-user.md)).
_Avoid_: hub, conductor.

**Lead**:
The role that runs a project's outcomes, reads the architect's design and gives "go" unless the action's class needs the User, and gives the one answer after the readings (the User, 2026-11-27, decisions 6, 8 and 19; [ADR 0077](docs/adr/0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md)).
_Avoid_: team lead, lane.

**Builder**:
The role that builds an outcome's change from the architect's design (the User, 2026-11-27, decision 6; [ADR 0077](docs/adr/0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md)).
_Avoid_: developer, worker.

**Verifier**:
The role that writes an outcome's proof from the order, not from the code, and runs it as a reading, when a team or project opts in with `readers: "full"` (the User, 2026-11-27, decisions 6 and 19; [ADR 0077](docs/adr/0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md)).
_Avoid_: tester, QA.

**Reviewer**:
The role that tries to break an outcome's result and checks that every test is justified (the User, 2026-11-27, decisions 6, 19 and 46).
_Avoid_: approver.

**Architect**:
The role that writes each outcome's design and checks the result against the design ([ADR 0077](docs/adr/0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md)).
_Avoid_: tech lead.

**Area seat**:
The seat of the `area` role. It holds one area's context for as long as the area lives and opens its topics (the User, 2026-11-30, W66; [ADR 0073](docs/adr/0073-an-area-is-a-long-lived-case-with-its-own-seat-architect-and-topics.md)).
_Avoid_: hub, operator.

**Area architect**:
The role that answers for quality and order across one area (the User, 2026-11-30, W66; [ADR 0073](docs/adr/0073-an-area-is-a-long-lived-case-with-its-own-seat-architect-and-topics.md)).
_Avoid_: chief architect.

**Retro**:
A case that examines decisions in one project's work. Its `retro` seat reconstructs what an agent knew at the time and proposes ways to improve future decisions ([ADR 0143](docs/adr/0143-retro-and-garden.md)). This role replaces the former `maintainer` role. Historical facts keep their original role names (the User, 2026-12-12, [ADR 0122](docs/adr/0122-retro-learns-from-execution.md)).

**Participation**:
One recorded turn attributed to one outcome. A Retro can examine it while delivery continues. A shared turn can contribute to several outcomes (the User, 2026-12-19, [ADR 0142](docs/adr/0142-investigate-participations-and-revisit-delivered-changes.md)).

**Gardener**:
The seat that looks for choices a repository can remove and tests a simpler default in isolation ([ADR 0143](docs/adr/0143-retro-and-garden.md)).

**Seating**:
The configuration of which model and effort sit in each role, kept apart from the rules. It is not a lease of an account, which the priority role makes while running (the User, 2026-11-27, decision 7; [ADR 0005](docs/adr/0005-seating-and-account-pools-replace-the-roster.md)). In telar's terms it is part of a version's roster part ([telar ADR 0009](https://github.com/aitoroses/telar/blob/main/docs/adr/0009-a-version-has-a-cases-part-and-a-roster-part.md)).
_Avoid_: roster (in guild's prose), assignment.

**Account pool**:
The declared accounts (`accounts[]`) of a team's configuration, with their provider, cap, optional default model and effort, provider options, area boundaries (`allowedAreas`), and enabled state (the User, 2026-11-27, decision 7; [ADR 0005](docs/adr/0005-seating-and-account-pools-replace-the-roster.md); amended by the User, 2026-12-02, [ADR 0078](docs/adr/0078-scoped-routing-and-account-definitions-live-in-team-configuration.md)).
_Avoid_: account list, quota.

**Routing rule**:
An entry in `routing[]` pairing a `match` scope (`area`, `project`, `topicKind`, `role`) with a preferred account/model/effort target (`prefer`) and an ordered `fallback` chain, resolved deterministically by specificity (`project` > `area` > `topicKind` > `role`) and projected into adopted `rules` (the User, 2026-12-02, [ADR 0078](docs/adr/0078-scoped-routing-and-account-definitions-live-in-team-configuration.md)). An optional `maxEstimatedLines` bound matches only a seat whose bound case's design has `estimatedLines` at most it, and breaks ties between equally specific rules (the maintainer, 2026-12-07, [ADR 0101](docs/adr/0101-a-routing-rule-can-match-a-design-size.md)).
_Avoid_: pool (for routing preferences), triage (which picks a protocol).

**Priority role**:
The machine's role that leases an account to a seat, moves it when quota runs out, and picks between requests when two want the last of something (the User, 2026-11-27, decision 7; [telar ADR 0015](https://github.com/aitoroses/telar/blob/main/docs/adr/0015-the-machine-is-an-installation-of-std.md)).
_Avoid_: scheduler, conductor.

**Jev**:
A decision-engine plugin in guild's world that sits as a seat on a ladder. It is not a role, and the core does not know it (the User, 2026-11-27, decision 24; [ADR 0018](docs/adr/0018-every-need-is-a-check-a-judgment-or-an-authorization.md)).
_Avoid_: Jev role, classifier role.

## Work

**Project**:
A file in the configuration that names its repos, done-when, limits, production readiness, area and the protocols its work may use. Its work is outcomes run by its lead (the User, 2026-11-27, decisions 8 and 42; [ADR 0006](docs/adr/0006-a-project-is-a-configuration-file-built-from-composable-kinds.md)).
_Avoid_: card, lane, workstream.

**Repo**:
A first-class part of a project, with its own ideal, recipes, CI and production check. A project has one or more (the User, 2026-11-27, decision 40; [ADR 0007](docs/adr/0007-a-repo-is-first-class-and-settings-resolve-by-specificity.md)).
_Avoid_: codebase (for the configured element), service.

**Area**:
A long-lived case on the `area` protocol, one per configured area, that groups projects and opens topics. It has its own seat and its own architect (the User, 2026-11-30, W66; [ADR 0073](docs/adr/0073-an-area-is-a-long-lived-case-with-its-own-seat-architect-and-topics.md)).
_Avoid_: hub, domain.

**Topic**:
A conversation that an area opens, held by its own topic seat. It isolates one need (the User, 2026-11-30, W66; [ADR 0073](docs/adr/0073-an-area-is-a-long-lived-case-with-its-own-seat-architect-and-topics.md)).
_Avoid_: thread, lane.

**Project kind**:
A composable preset for projects. A project is its kinds plus overrides (the User, 2026-11-27, decision 41; [ADR 0006](docs/adr/0006-a-project-is-a-configuration-file-built-from-composable-kinds.md)).
_Avoid_: template, type.

**Specificity**:
The order in which a setting resolves: repo, then project, then area, then guild's default (the User, 2026-11-27, decision 44; [ADR 0007](docs/adr/0007-a-repo-is-first-class-and-settings-resolve-by-specificity.md)).
_Avoid_: inheritance, cascade.

**Conversation**:
A case on the `conversation` protocol in which the User and the chief of staff talk about one subject, person or ritual, with a done-when. It cannot close while its children are open (the User, 2026-11-27, decision 9; [ADR 0008](docs/adr/0008-the-user-talks-to-guild-through-conversations-with-the-chief-of-staff.md)).
_Avoid_: topic, thread, chat.

**Ritual**:
A series of conversation cases on a cadence, such as a weekly review, each case following the last (the User, 2026-11-27, decision 9).
_Avoid_: recurring topic, cron.

**Outcome**:
A case on the `outcome` protocol: one change, from its order through the readings and merge to seen in production and closed. A project that is not production-ready ends its outcomes at released, with an explicit decision when the repo declares a `measureCommand`, and by itself when it declares none (the User, 2026-11-27, decisions 8, 19 and 22; [ADR 0009](docs/adr/0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md); amended by the User, 2026-12-04, [ADR 0079](docs/adr/0079-an-outcome-on-a-repo-with-no-measure-closes-by-itself-at-released.md)).
_Avoid_: card, task, ticket, lane.

**Part replacement**:
The lead's recorded link on a split parent from a withdrawn part to the outcome that delivered its work instead, made with `ReplacePart` and recorded with its decision, which carries the pair. parts-done counts the withdrawn part once that outcome has closed, and a replacement never chains. Proposed: the chief of staff's order, 2026-12-13, decision f-024750, not yet decided by the User ([ADR 0131](docs/adr/0131-a-withdrawn-part-counts-only-through-a-recorded-closed-replacement.md)).
_Avoid_: substitute part, re-parenting.

**Order**:
What a seat sends to open an outcome. The order template asks what the change removes or simplifies with the same weight as its tests (the User, 2026-11-27, decisions 9, 19 and 46).
_Avoid_: request, brief.

**Decision**:
What a role decides while it answers, as typed fields of that answer: what was decided, why, the evidence, and the earlier decision it supersedes. It is recorded once, on the case the answer is on, and read through each seat's lineage. Its id is the answer's fact id and its index (the User, 2026-12-05, the production-ready design D; [ADR 0084](docs/adr/0084-decisions-are-typed-answer-fields-recorded-on-their-own-case.md)).
_Avoid_: governing decision, rationale, deviation note.

**Consult**:
A question a builder, verifier or reviewer asked with its own `Ask`, opened as a case under the asker's case and owed by a named role: the architect for a builder, who may forward it to the lead, and the lead for a verifier or reviewer. The owner answers it, or closes it once the asker withdrew it (the User, 2026-12-05, the production-ready design F8; [ADR 0090](docs/adr/0090-a-case-bound-seats-dialog-becomes-a-consult.md); lead decision 2026-12-07, [ADR 0096](docs/adr/0096-every-question-is-an-ask-and-the-runner-redirects-every-dialog.md)).
_Avoid_: user question, clarification.

**Default answer rule**:
The system answers its own doubts: the default answer is the one that keeps the system's quality and health, the best design, within the outcome's doneWhen and outOfScope, with the decisions already on the trail applied. A doubt it settles ends as a decision, never as a consult (the User, 2026-12-05; [ADR 0090](docs/adr/0090-a-case-bound-seats-dialog-becomes-a-consult.md)).

**Proof**:
The evidence that an outcome does what its order asks, which the verifier writes from the order on the outcome while it is proving, before the build, and runs as a reading, with `readers: "full"`: proof scenarios and `proofChecks`, each a setup, a command and its expected output (the User, 2026-11-27, decision 19; [ADR 0077](docs/adr/0077-the-architect-designs-the-lead-says-go-and-one-reviewer-reads.md); amended by the User, 2026-12-04, [ADR 0081](docs/adr/0081-the-verifier-proves-on-the-outcome-before-the-build.md)). It is not telar's check, a need a program pays.
_Avoid_: test plan.

**Prior findings**:
The findings of the reopen that sent an outcome back to building, which the next round's readings carry. The reviewer answers each one in `priorResolutions` as fixed or still open (the User, 2026-12-04, [ADR 0082](docs/adr/0082-later-readings-converge-on-prior-findings.md)).
_Avoid_: old comments, review history.

**Proof findings**:
The findings of the lead's `Reprove`, recorded on the outcome as `proofFindings`: each names the proof check or scenario it disputes, quotes the words of the order it contradicts, and says how the proof misreads them. The verifier rewrites only what they name. Proposed: the telar maintainer's, 2026-12-06, not yet decided by the User ([ADR 0089](docs/adr/0089-the-lead-sends-a-proof-that-misreads-the-order-back-to-the-verifier.md)).
_Avoid_: proof review, proof bug.

**Pending findings**:
The `priorFindings`, `proofFindings` and `findings` still on a case a seat owes on and on its open child cases. The first prompt of every fresh or adopted thread lists them, so a seat acts on them without the context that held them (the User's order c-000630, 2026-12-08, [ADR 0104](docs/adr/0104-a-seat-keeps-one-thread.md), amended by [ADR 0128](docs/adr/0128-the-bb-runner-is-retired-in-steps.md)).
_Avoid_: open comments, review backlog.

**Reprove**:
The lead's answer that sends a proof which misreads the order from `building` back to `proving`, once per outcome; a second dispute escalates. Proposed: the telar maintainer's, 2026-12-06, not yet decided by the User ([ADR 0089](docs/adr/0089-the-lead-sends-a-proof-that-misreads-the-order-back-to-the-verifier.md)).
_Avoid_: re-proof, proof reopen.

**Stop**:
The lead's answer that stops an outcome in `building` whose work cannot finish and escalates it to the chief of staff, who ends it with `EndEscalation` or resumes it with `GrantExtraReopen` or `GrantExtraDesignReopen`. A stopped outcome records no result. Proposed: the telar maintainer's, 2026-12-06, not yet decided by the User ([ADR 0092](docs/adr/0092-the-lead-stops-an-outcome-that-cannot-finish-building.md)).
_Avoid_: abort, cancel build.

**Turn**:
The role, or the host, that moves an open protocol state. A step another role answers from that state is optional, so it opens no debt, and `guildInstallation` refuses one that is not. The rule was the maintainer's on the User's word, 2026-12-08; the term is proposed, not yet decided by the User ([ADR 0103](docs/adr/0103-a-debt-with-no-moving-variant-is-standing.md)).
_Avoid_: owner, holder of the debt.

**Wait**:
Parking an open case on another open case or an observed check using `telar wait <case> --on <case>... --reason "..."` (or `--check <check> --args <json>`). telar validates target validity and cycle-freedom (`WAIT_CYCLE`) at write time, stops waking the seat or marking the case stuck while the wait is active, and clears the wait automatically once every target settles or an answer moves the case. Replaces the retired per-shape `Await` / `CancelAwait` variants and `awaiting*` states across guild protocols. A private poll or verbal hold is not a wait ([ADR 0109](docs/adr/0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md)).
_Avoid_: poll, sleep, blocked, per-shape Await.

**Held note**:
The chief of staff's `Hold` answer on a root conversation: a note to act on once the cases it names in `after` have ended. It opens a `hold` case that waits on the trail. On the pass that ends the last named case the hold is due, and the chief of staff owes it until it answers `Order` or `OrderPart` (the outcome opens under the root conversation), `Hold` (wait again on new cases) or `Drop`. The chief's `Drop` also ends a hold that can never come due. A plain `Note` waits for nothing. Proposed: the lead's, 2026-12-08, on outcome c-000602, and 2026-12-12, on outcome c-000330, not yet decided by the User ([ADR 0102](docs/adr/0102-a-held-note-waits-on-the-trail-for-the-cases-it-names.md), [ADR 0121](docs/adr/0121-a-due-hold-is-a-debt-on-the-chief-of-staff.md)).
_Avoid_: queued note, reminder, follow-up.

**Reproduction**:
A runnable form of a reading's finding, stored with its outcome, that the next round reruns before anyone reads again. Proposed: the maintainer's, 2026-11-28, not yet decided by the User ([ADR 0009](docs/adr/0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md#findings-carry-a-reproduction)).
_Avoid_: repro script, regression note.

**Released**:
The state of an outcome after its merge and before seen (the User, 2026-11-27, decisions 19 and 22).
_Avoid_: deployed, shipped.

**Seen**:
The state of an outcome whose change was observed in production, by a production check or by a judgment with evidence (the User, 2026-11-27, decisions 19 and 22; [ADR 0011](docs/adr/0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md)).
_Avoid_: done, deployed.

**Production check**:
A repo's way of observing a change in production: a version or health endpoint, a log query, or an agent's judgment that ran the check and brings back evidence (the User, 2026-11-27, decision 22; [ADR 0043](docs/adr/0043-a-project-is-production-ready-when-one-of-its-repos-has-a-production-check.md)).
_Avoid_: smoke test, health check (for this).

**Production-ready**:
Said of a project in the configuration: at least one of its repos has a live production check, and every other repo says why it has none. An outcome's own arrival is shown by its seen state, not by this setting (the User, 2026-11-27, decision 22; the repo rule is the maintainer's, [ADR 0043](docs/adr/0043-a-project-is-production-ready-when-one-of-its-repos-has-a-production-check.md)).
_Avoid_: live, deployed.

**Triage**:
The choice, among the protocols a project allows, of the one a piece of work follows (the User, 2026-11-27, decision 42).
_Avoid_: routing (for this choice).

## Needs and judgment

**Need**:
What must hold for a step to move. Every need is one of three kinds: a check, an answer of a declared shape, or an authorization by a class (the User, 2026-11-27, decisions 23 and 29; [ADR 0018](docs/adr/0018-every-need-is-a-check-a-judgment-or-an-authorization.md)).
_Avoid_: gate, condition, requirement.

**Threat model**:
What a guarantee protects against. guild's type and lint guarantees protect against honest mistakes in guild and team code, not against code written to get around them. Proposed: the maintainer's, 2026-11-28, not yet decided by the User ([ADR 0055](docs/adr/0055-every-guarantee-states-its-threat-model.md)).
_Avoid_: security model, trust boundary (for this).

**Judgment**:
An answer of a closed shape: one option from a fixed list, given by the seats of a ladder. It is a kind of answer, not a fourth kind of need, and every answer is a fact (the User, 2026-11-27, decisions 23, 28 and 29).
_Avoid_: verdict (telar's std word for a fixed answer set), opinion.

**Question**:
The versioned template a judgment asks, with a one-line description of each option (the User, 2026-11-27, decision 25).
_Avoid_: prompt.

**Ladder**:
The seats that may answer a question and the policy between them, both programmable. std's default orders seats from the cheapest and climbs when confidence is under a threshold; majority, agreement and cost-aware ladders are plugins (the User, 2026-11-27, decisions 23, 25 and 28; [ADR 0019](docs/adr/0019-ladders-start-conservative-and-calibrate-on-guilds-own-corrections.md)).
_Avoid_: escalation chain, cascade.

**Reaction**:
std's protocol for work that starts on its own: trigger, judgment, route, with a dedupe key and a bound. A reaction case starts from a world event, a schedule or a query condition (the User, 2026-11-27, decisions 30 and 31; [ADR 0017](docs/adr/0017-alerts-and-automations-are-reactions.md)).
_Avoid_: hook, trigger (for the case itself).

**Automation**:
A file of guild or of a configuration that uses the reaction protocol, or a protocol of its own, to start work on its own (the User, 2026-11-27, decision 31).
_Avoid_: bot, job.

**Alert**:
A rule: a query, a condition, a cadence and an owning role. When it fires it opens one case for that role, a conversation when it needs the User, and no second case while that one is open (the User, 2026-11-27, decisions 16 and 30; [ADR 0017](docs/adr/0017-alerts-and-automations-are-reactions.md)).
_Avoid_: notification (that is what reaches the User), alarm.

**Source**:
A world plugin with granted powers that turns the events of an outside system, such as CI, GitHub, chat or cron, into typed facts at the boundary (the User, 2026-11-27, decision 32).
_Avoid_: integration, connector.

## Messages

**Brief**:
The shape of every text a person reads: headline, context, the ask, options each with its consequence, a recommendation with its reason, evidence as typed refs, and urgency (the User, 2026-11-27, decision 60; [ADR 0029](docs/adr/0029-every-text-a-person-reads-is-a-brief.md)). Defined in telar's std.
_Avoid_: summary, notice, update.

**Typed ref**:
A reference to a case, pull request, run or other thing by kind and id, shown by renderers as a titled link. The only way an id appears in a text (the User, 2026-11-27, decision 60).
_Avoid_: bare id, link.

**Ack**:
The acknowledgement a message kind or a protocol declares, resolved by specificity: none, read, an answer of std's `Ack` shape (understood, will-do, or cannot with a reason), or a shape of its own, with a deadline (`within`) and a policy for a miss (`onMiss`). Sent, delivered, read and acked are facts (the User, 2026-11-27, decision 65; [ADR 0031](docs/adr/0031-each-message-kind-declares-its-ack.md)).
_Avoid_: receipt, callback.

**Word**:
The message kind an outsider (the User or the maintainer) sends to a role on a case with `telar send`: one Brief that informs and wakes the role's seat, with ack none, and never moves the case. It replaces reaching a seat through a stored thread id (the User, 2026-12-05; [ADR 0085](docs/adr/0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md)).
_Avoid_: ping, direct message.

**Notification**:
A message to the User, by a channel plugin, about something that blocks on the User: a question work depends on, or an approval (the User, 2026-11-27, decision 52; [ADR 0026](docs/adr/0026-notifications-go-out-only-for-what-blocks.md)).
_Avoid_: notice, ping, wake.

## Health and the garden

**Ideal**:
What a codebase should be, kept in its repo as `docs/ideal.md` with one check per measurable sentence. An area's ideal lives in the configuration (the User, 2026-11-27, decision 10; [ADR 0012](docs/adr/0012-each-repo-keeps-its-ideal-and-nothing-measured-may-get-worse.md)).
_Avoid_: standards, guidelines.

**Health**:
How far a codebase is from its ideal. Guild checks the repo's declared measures for regressions when an outcome closes ([ADR 0012](docs/adr/0012-each-repo-keeps-its-ideal-and-nothing-measured-may-get-worse.md)).
_Avoid_: health file (it is a view), vital signs (those are guild's).

**Garden**:
A case that investigates how one repository's code, architecture or tooling can make the right action the default ([ADR 0143](docs/adr/0143-retro-and-garden.md)).
_Avoid_: codebase quality, tech debt.

**Gardening**:
The gardener's work of finding a problem, reproducing it and testing a change in a disposable copy ([ADR 0123](docs/adr/0123-garden-tests-proposals-in-isolation.md)).
_Avoid_: cleanup, refactoring sprint.

**Improvement**:
A follow-up case for an accepted or deferred proposal from Retro or Garden. The chief of staff revisits a deferral and evaluates the effect of an accepted change after its outcome closes (the User, 2026-12-12, [ADR 0122](docs/adr/0122-retro-learns-from-execution.md)).

**Prune**:
To remove or simplify code within an outcome. Every outcome's design states what it prunes, and closing prunes one thing (the User, 2026-11-27, decision 46).
_Avoid_: cleanup.

**Generated artifact**:
A file a program derives from a source in the repo, such as a scenario's JSON from its builder. It is not committed beside its source unless a decision says why. Proposed: the maintainer's, 2026-11-28, not yet decided by the User ([ADR 0051](docs/adr/0051-a-change-above-1000-lines-is-judged-for-a-split.md#generated-files-count-apart)). One that is committed is marked `linguist-generated` in `.gitattributes` and does not count toward production lines (the User, 2026-12-04, [ADR 0080](docs/adr/0080-pr-size-counts-production-lines.md)).
_Avoid_: build output, fixture.

**Production lines**:
The additions + deletions of a pull request against its base that are neither tests, scenarios, docs, Markdown, lockfiles nor `linguist-generated` files, counted by one `git diff --shortstat` command. The design's `estimatedLines` and the result's `prodChangedLines` count them, and only they count against the PR size bound (the User, 2026-12-04, [ADR 0080](docs/adr/0080-pr-size-counts-production-lines.md)).
_Avoid_: changed lines, LOC.

**Step id**:
A stable identifier for one step of a scenario, used by probes to address steps without positional indices. Carried as a `[id:<step-id>]` prefix in `step.note` until `telar.scenario/1` accepts a first-class `id` field. Proposed: the maintainer's, 2026-11-29, not yet decided by the User ([ADR 0056](docs/adr/0056-a-scenario-step-id-lives-in-the-note-until-telar-accepts-a-step-id-field.md)).
_Avoid_: step index, step name.

## Data

**Fact**:
One typed entry of the trail, with its provenance (the User, 2026-11-27, decisions 14 and 36).
_Avoid_: event, log line, record.

**Provenance**:
The source, ref and method of a fact or measure: where it came from, what it points to there, and how it was taken (the User, 2026-11-27, decision 36; [ADR 0016](docs/adr/0016-facts-carry-provenance-and-external-tables-are-joined-not-copied.md)).
_Avoid_: metadata, origin.

**External table**:
Data a source plugin declares and reads from outside the trail, materialized on demand and joined by queries, not copied in (the User, 2026-11-27, decision 36).
_Avoid_: import, mirror.

**Measure**:
One long-format row: a name, a value and the fixed dimensions case, project, repo, role, seat, model, account and spec version. A measure a repo does not produce is n/a, never zero (the User, 2026-11-27, decisions 15, 40 and 41; [ADR 0015](docs/adr/0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md)).
_Avoid_: metric, stat.

**Measure catalog**:
The declaration of each measure's name, unit, kind (counter, gauge or duration) and the aggregations that make sense for it (the User, 2026-11-27, decision 15).
_Avoid_: metrics registry, schema (telar's word).

**Query**:
A named, versioned SQL query over the trail whose rows are typed by an Effect Schema (the User, 2026-11-27, decisions 14 and 27; [ADR 0014](docs/adr/0014-the-trail-is-the-one-truth-and-queries-are-plain-sql-with-effect-schema.md)).
_Avoid_: report, script.

**Chart view**:
A file that pairs a query with a chart kind, for clients to render. It is not a seat's view of the trail, not a panel and not a component (the User, 2026-11-27, decision 17, where it is called a view). The name "chart view" is proposed, to keep it apart from telar's view.
_Avoid_: view (alone), report.

**Vital signs**:
The named queries that say whether guild pays for itself, one family per goal: works, converges, arrives and costs little (the User, 2026-11-27, decision 34; [ADR 0021](docs/adr/0021-vital-signs-are-named-queries-one-family-per-goal.md)).
_Avoid_: KPIs, health (that is a codebase's).

**Target**:
A programmable value a measure may be steered toward (the User, 2026-11-27, decisions 34 and 45).
_Avoid_: goal, threshold (a ladder's).

**Correction**:
A fact recording that the User reopened, declined, overrode or said "not like this" to something, classified by what it corrects (the User, 2026-11-27, decision 35; [ADR 0022](docs/adr/0022-corrections-are-classified-facts.md)).
_Avoid_: feedback, feedback memory.

**Round**:
The original proposal for a maintainer's improvement cycle (the User, 2026-11-27, decision 38). See **Retro** and **Improvement** for the current protocols ([ADR 0122](docs/adr/0122-retro-learns-from-execution.md)).

**Workspace**:
One seat's worktree for temporary work, prepared by guild with telar/std `gitWorkspace` inside a root telar grants, and deleted when the seat's runner ends (the User, 2026-11-27, decisions 77 and 78; [ADR 0035](docs/adr/0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md); the User, 2026-11-30, [ADR 0076](docs/adr/0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md)).
_Avoid_: scratch.

## The desk

**Desk**:
guild's interface for the User: one client of telar's single protocol, sitting in the User's seat, where every action answers a debt or opens a case (the User, 2026-11-27, decisions 49, 50 and 56; [ADR 0024](docs/adr/0024-the-desk-is-one-client-of-the-single-protocol.md)).
_Avoid_: dashboard (one of its screens, [ADR 0053](docs/adr/0053-the-activity-dashboard-has-six-actionable-zones.md)), app.

**Panel**:
A plugin that describes what a client shows, as a serializable tree of pieces, and runs in the installation with the seat's view (the User, 2026-11-27, decisions 51, 54 and 55; [ADR 0025](docs/adr/0025-panels-describe-and-clients-render.md)).
_Avoid_: widget, page.

**Piece**:
One element of the closed vocabulary panels are written in, with its own Effect Schema. Plugins add pieces by bringing their schema, a component per client and a fallback built from basic pieces (the User, 2026-11-27, decision 54).
_Avoid_: component (that is a renderer's).

**Renderer**:
A client's typed registry from each piece to the component that draws it (the User, 2026-11-27, decision 54).
_Avoid_: theme, view.

**Pilot**:
The move of one real project to guild whole, with a way back, compared with its own earlier numbers (the User, 2026-11-27, decisions 74(b) and 76; [ADR 0034](docs/adr/0034-migration-is-a-pilot-not-a-process-shadow.md)).
_Avoid_: shadow, migration (telar's word for moving open cases).

## Retired words

hub, notice, callback, tell and wake (the User, 2026-11-27, decision 6); card and lane (decision 8); roster for guild's seating (decision 7); blob, for what a case produces (the User, 2026-11-30, W70 revised by W71 H, [ADR 0036](docs/adr/0036-what-a-case-produces-is-stored-by-content.md) superseded): the trail names it with a ref. Use the terms above instead.
