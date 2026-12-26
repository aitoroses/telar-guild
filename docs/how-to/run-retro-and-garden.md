# Run Retro and Garden

Choose [Retro or Garden](../learn/measures-and-health.md#retro-and-garden) by the question you want answered. Start with a [configured team](configure-your-team.md). This example uses project `alpha` and repo `alpha-svc`. Replace both with your own ids.

## Enable investigations

Add either or both settings to your team configuration. For a single project, put them in that project's `overrides`.

```ts
const investigations = {
  retro: true,
  garden: true,
} as const;
```

The chief sees a Retro suggestion every five completed outcomes per project and a Garden suggestion every ten per repository. To try Garden after the next delivery, use `garden: { everyOutcomes: 1 }`. Pick any positive integer for either role. [Retro and garden settings](../reference/config.md#retro-and-garden) lists the optional controls.

One successful outcome counts once, even if it took four parts. If it touched two repos, each gets one delivery. Cancelled or escalated work does not count. A successful full investigation starts its next count from the time it opened, so work delivered during the investigation counts next time. A targeted Retro leaves the project count intact.

If upgrading, remove `maintainer` from seating, machine roles and routing. Choose [automated](#automate-investigations) or [manual seating](../learn/configuration-and-seating.md#seating-and-runners) independently for each role.

Check the configuration. Let the host adopt it on its next pass or run one pass yourself.

```sh
telar check
telar host --once
```

## Ask the chief of staff

Ask “Which review findings keep coming back in alpha?” The chief opens [Retro](../learn/measures-and-health.md#retro-and-garden) in the project's area. Ask about a single completed outcome to leave the full project window untouched.

```sh
telar query retro-window alpha all --limit 0 --json
```

Look for matching findings across outcomes. Ask which evidence the reviewer had when they accepted each change.

Check the original approval before concluding that a requirement first appeared in review. Retro reserves up to 1,200 characters for the assignment and uses the rest of a shared 2,400 characters for the approval. A 200-character assignment leaves 2,200 for the approval. If you see `[omitted]`, open the outcome with `telar case <id> --data --json` and read `data.approvalTerms`.

The reference worker keeps the ten most recent findings. For a finished outcome, it checks that the last reading with findings matches the project, outcome, round and submitted commit. Its visible findings share 3,600 characters of detail. Four findings each get up to 900 characters, even when titles repeat. The analyst sees these excerpts after the interview question is chosen. The summary lists only the last three titles. Open the reading for the full text.

The submitted head can differ from the commit on the target branch. A successful `github.merged` check for the same repository and head can supply `merged.commit` and the supporting `merged.fact`. The reference worker prints that pair under `Integrated` and links the full commit and check in the report. A decision to merge proves intent only. If `merged` is null, leave the integration commit unknown.

The worker marks an omitted sentence when the analyst names either known commit in its summary using seven or more hex digits. Even an accurate sentence can be omitted. Use the linked check to verify attribution. This guard covers the summary only.

To start with Garden, ask “Can we give callers one obvious way to validate input in `alpha-svc`?” The chief can open a `shape` investigation even if no review has flagged a problem.

```sh
telar query garden-context alpha alpha-svc --json
```

A final commit can fix a comment while an earlier one changed the code. Check `merged` on the closed outcome. It gives the integration commit and the fact that verified it against the submitted head and repository. It is null without a matching check that identifies one commit. Garden passes the commit to the source reader alongside the reviewed revision. A reader can compare a verified squash against its parent when both revisions have the same tree. Check which range and files the reader included before drawing conclusions. A source challenge still uses only the requested revision.

When the builder reports `AlreadyMet`, Garden receives the recorded result for that round. The builder verified an existing revision. Use the last commit to understand the repository and give credit for the change only when you have separate evidence of authorship. A line count of zero alone cannot identify this outcome.

Run `telar query improvements-due --json` to see the chief's suggestions. An existing area uses its history as soon as it adopts the new policy. Even after 50 deliveries, a project gets one Retro suggestion. If the area stays pinned, check the open child named by `telar check` before expecting the schedule to change.

A routine Garden report can compare the selected delivery with up to nine earlier closed outcomes in the same repository. Each earlier outcome contributes at most the first finding's title and reading ID, even if the review passed. Follow the cited outcomes and check the original readings before acting. Two similar titles can describe different causes or problems that have already been fixed.

With a verified integration, Garden also gives the reader up to five distinct file references from builder decisions. For example, a documentation change can leave an empty diff after filtering by language. The reader can check whether a cited page changed and include the relevant diff if the installation permits it. A citation alone grants no access. An empty filtered diff leaves the change unverified.

The operator handling each manual seat follows [the investigation instructions](../../skills/guild/improvements.md). The host does not launch a runner for those seats. Use `telar case <id>` to find the owing seat. When more than one manual seat can answer, pass `--seat <seat>` to `telar answer`.

### How many deliveries remain?

An empty list of suggestions can be normal. To see progress before the next suggestion, run

```sh
telar query investigation-progress --limit 0 --json
```

For example, after two successful deliveries in a new project with one repository and both settings enabled, expect these counts.

| Mode   | Scope      | `activity` | `threshold` | `remaining` |
| ------ | ---------- | ---------: | ----------: | ----------: |
| Retro  | Project    |          2 |           5 |           3 |
| Garden | Repository |          2 |          10 |           8 |

Each successful root counts once per scope, even when several parts touch the same repository. A successful full investigation starts its next count at the time it opened, so work delivered during the run still counts. A targeted Retro or a Garden challenge leaves the count intact.

The view uses the area's adopted settings and the records visible to the caller. A restricted seat can see fewer deliveries. Active investigations temporarily hide their scope. Calendar-only schedules have no delivery threshold and appear only when due in `improvements-due`. Where both triggers apply, the calendar can come first. Zero remaining means the threshold was reached. Use `improvements-due` for the decision to act and check the notifier separately to confirm it is running.

### Direct a specific investigation

Describe the symptom, the result you need and the constraints. The chief finds the evidence. You can ask for either role independently.

- Ask “Which checks helped us decide to stop?” Name the attempt in `OpenFocusedRetro`. If it ended in `abandoned` or `escalation-closed`, the reference worker gives the analyst the recorded reason after planning the interview. The report labels the stop. This leaves the project window and any pending effectiveness measurement untouched.
- Ask “Why did we accept the handoff before the import check ran?” The chief uses `OpenFocusedRetro` with a completed outcome and an open question. Retro compares the decision with the final review and asks the participant if the record leaves a gap. A case visible to the chief may predate the investigator's access.
- Ask “What made the first submission look ready?” For one exact turn, give the chief its work fact from `turns[].fact` in `telar query retro-window PROJECT OUTCOME --limit 0 --json`. A seat can see the outcome with an empty turn list. The chief uses `OpenTurnRetro` with that fact as `targetWork`. The reference worker checks it against the outcome before asking a question. The session can include later work, so compare recollection with the records from that attempt.
- Ask “What informed the last correction before we stopped the experiment?” Name the withdrawn outcome. Its last state may still be `reading`. A targeted `retro-window` shows the cancellation fact and reason alongside that state. The chief can use `OpenFocusedRetro` to investigate without reopening the work. The attempt stays out of delivery counts and follow-up samples.
- Ask “Could the last delivery have avoided the new duplication?” Check `telar query garden-context PROJECT REPO --json` first. The reference worker uses the latest visible closed outcome for `OpenChallenge`. Confirm that its diff covers the question. Naming a different case or path in the prompt cannot change the sample.
- Ask “Can we cut the cost of checking imports without losing coverage?” The chief uses `OpenSourceChallenge` with the measured commit, workload, results and constraints. Reuse valid measurements. If they are missing, measure the command first. Only a repeat measurement establishes the effect.

With open scope and a catalog, set `source.files` to `[]`. Pass observations, names from the output, known entry points and relevant case IDs. For example, “The export took 74 seconds. The final job was validate. What limits the time we could save?” Garden selects up to five excerpts from a filtered index of that revision. Once it reports, the chief can use the recorded timings to check which job would finish last if validation ran faster.

When revisiting an earlier decision, name its case in the question. For example, ask “Does the new export still fail the empty input check from c-000042?” The reference analyzer looks for citations such as `tests/export.ts:42` in the recorded reason for the named improvement. It passes up to five distinct locations from the same project and repository to the catalog as optional hints. A worker can ignore them. Apply the usual file policy and check the location at the measured revision before offering it. Lines may have moved. Only the excerpts Garden actually selected count as inspected.

The chief checks the cited paths and verifies the claims that matter to the decision. For example, if Garden suspects two checks cover the same imports, compare their inputs before approving removal. If nothing fits, the worker reports a gap and the chief decides whether new evidence justifies another attempt.

For a restricted question, or a worker without an index, supply the exact locations. For example, select the command loop, the import checker and a caller that checks imports in batches. The worker reads only those excerpts. Garden cannot add more files.

For a withdrawal, compare the escalation reply with `cancellation.withdrawal`. The latter identifies the role that withdrew this outcome in the cancellation batch. A child cancelled along with its parent can have no withdrawal of its own. `cancellation.pendingWait` identifies the last visible wait still outstanding at cancellation. When `onParent` is 1, check whether the parent also depended on this outcome. The wait alone cannot establish that or tell you who prompted recovery.

Read `untilCancellationMs` on each final escalation reply and on the pending wait. Both intervals end at cancellation. For example, if the reply preceded cancellation by ten minutes and the wait by four, the wait began six minutes after the reply. Adding the intervals would count those four minutes twice. The worker reports the intervals even when the analyst overlooks the delay. A missing interval gives no timing evidence. Check the reply itself before treating it as a decision to stop.

Before suggesting reuse, check what the caller can access. For example, the batch checker may need an index that only the second caller builds. Cite where the index comes from and say whether the first caller can use it. If the answer is unknown, ask Garden how to measure the cost of building the index. Keep the coverage requirement and leave the choice of implementation open.

Keep the path from the command to the operation visible. If two excerpts overlap, replace one with a contract test or a comparable caller. Tell Garden which guarantees the test covers. A test that checks every value in a report may say nothing about their order.

Check which files the worker accepts before choosing excerpts. One rejected file blocks the whole request. For example, if the worker accepts code but excludes Markdown, summarize the relevant decision in the prompt. A worker can report the rejected location by position in the list, counting from one. For a recurring problem, give Garden the measurements from comparable cases before it assesses the benefit.

A measured problem can justify a small experiment before anyone knows the cause. For example, compare the same imports with one and many callers. If the number of checks stays constant, stop before changing the checker. If it grows with callers, try batching and compare coverage and elapsed time. The chief checks scope and approval before anyone runs the experiment.

Before opening a source challenge, check that Garden can read the measured commit from a branch or tag in its repository. Prefer a measured commit on the default branch. After a squash, the original PR commit may appear in the hosting service but be missing from Garden's copy. If the integrated commit has comparable results of its own, cite those and keep the PR measurements separate. Even identical trees can have different run times. If no measured revision is reachable, report the gap before spending an attempt.

Keep the question, constraints and stop conditions within 1,200 characters. Telar rejects a longer prompt before opening a directed investigation. Shorten the background and submit again. For a source challenge, include the options that change how the operation behaves. A second caller using different options may give a misleading comparison.

For advice alone, ask for a report only. For example, “Report only. What should we measure next and why?” The reference analyst should include the recommendation, evidence and test in the summary and leave `proposal` null. The chief can return the answer with `Report` without opening a separate decision. If you want a proposal to consider, say so. “Propose a change for review. Do not implement it” still allows a proposal. The chief checks the original scope even if the analyst returns a proposal by mistake.

If you gave the investigator a specific question, you should get an answer even when it proposes no change. On `Clean`, a focused Retro or Garden challenge moves to `reporting`. The chief answers `Report` on that same case with the result, the limits of the evidence and the cost. Run `telar case <id> --data --json` to compare the investigator's `summary` with the chief's `conclusion`. For example, an import check may be slow even when the data cannot tell which step caused the delay. Reporting grants no authority to retry.

To read a submitted Retro during triage or reporting, run `telar query retro-window PROJECT RUN --limit 1 --json`. Use the Retro case ID for `RUN`. Check the first row’s `case` before using its optional `report`. The report records the investigator’s evidence. The chief’s `conclusion` remains empty until closure. The project window and other outcome lookups still exclude pending reports.

If evidence is missing, look for `blocked` and the summary on the investigation. The chief owes `Cancel` with a reason. It can open one replacement if it finds new evidence within the mandate. A cancelled investigation leaves the delivery window intact. It grants no permission to close the underlying work.

## Automate investigations

The chief can open a due investigation during a normal turn. A dedicated runner takes the case, collects evidence and returns a report. A routine investigation with no proposal closes silently. A proposal goes to the chief for triage under the existing approval policy. Schedules alone never start a paid turn.

The host needs a trusted `guild-investigate` executable on its service path. The installation owns its model, authentication, process isolation and spend limits. Use [the worker contract](../reference/runners.md#guildrunnerinvestigation1) and the [reference analysis](../../scripts/investigation-analysis.ts) to connect those services. Keep the executable outside project worktrees. Without it, leave the seats manual.

If you install the reference analysis, keep [investigation-source.ts](../../scripts/investigation-source.ts) beside it. Pin and verify both files from the same release before switching the worker.

Review which projects can send selected records, instructions and tooling excerpts to that provider. Retro can also [interview a participant](#interview-a-participant) through Telar. Confirm permission for the entire source session or set `retro: { interviews: false }`.

When checking a verifier’s decision, compare the written expectations, the work the verifier reported and any changes the lead authorized. One run can cover several checks. Retro includes up to ten excerpts from each list in its report input when the reading matches the submitted round and revision. The interview question gets neither list. Missing evidence leaves the check unverified.

Add these entries to the existing `seating.roles` and run `telar check`. The explicit `manual: false` replaces the manual default.

```ts
const investigator = { manual: false, runner: "guild/runner/investigation/1" } as const;
const roles = { retro: investigator, gardener: investigator };
```

Run `telar query improvements-due --json`. The chief can open a suggestion on a normal turn. To reach an idle chief, follow the steps below. Inspect the resulting case with `telar case <id> --data --json` and check its summary, proposal and evidence. A worker reporting failure hands the investigation to the chief as [blocked](#direct-a-specific-investigation). To return to manual operation, stop the notifier, finish or cancel open investigations, then remove the runner entries.

The reference analysis samples one outcome in the window and up to ten recent outcomes for context. Give it pinned Git objects and keep repository code out of the analysis process. Use [manual investigation](../../skills/guild/improvement-workspace.md) for experiments requiring a build or a writable copy. An interview can cost extra. If its price is unknown the worker can report just the analyst subtotal in `analyst.usd`.

Retro compares the assignment with the proof available at each attempt. The interview plan and report use up to six invariants and six exclusions. The report also gets the lead's last six correction requests. Their details share 7,200 characters equally. When a detail exceeds its share, Retro keeps the start and end and marks the gap with `[omitted]`. The lead can add checks that the reviewer never requested. Check the original reading before attributing a finding to a reviewer. Match the submission and findings by round before using a test result to explain an earlier decision.

The reviewer can mark every previous request fixed and still reopen for a different problem. When the last finding comes from a verified reviewer `Reopen` on the current round and commit, Retro includes the review case and the recorded `fixed` or `still-open` status beside each visible request. It matches the original titles within that reading only. Missing, inconsistent or ambiguous answers leave the status unknown. The interview planner sees none of these answers.

If a particular decision matters to your Retro, name its fact in the prompt. For example, ask “What changed between f-000025 and f-000041?” On long outcomes the worker keeps the first two records and the final one. Up to four more slots go to the most recent decisions you named, then to other recent decisions. Both passes see the same records in time order. Naming a fact never fetches another case.

When Retro or Garden inspects an outcome, the worker looks for it in the project's `improvement-history`, including withdrawn attempts in `cancelledOutcomes`. You can ask “What evidence led to the stop?” without repeating the outcome ID. Check the original proposal against the decision and the result before recommending the same change.

To compare another change, include its proposal fact or the ID of its investigation, improvement or delivery in the prompt. The worker selects up to ten entries. Explicit matches come first, newest first. The inspected outcome gets the next available place. Both include a short excerpt of the proposed change. Recent entries fill the remaining places.

For a named comparison, look for `assessment` in the report input. It gives the chief's latest assessment fact, before and after observations, sample size and explanation. A sample size of zero indicates a qualitative check. Retro chooses its interview question before seeing this evidence.

The worker shares 4,200 characters across decision reasons and assessments. It includes a named assessment only when the full comparison fits alongside a 1,200-character allowance for the original decision. Recent decisions retain the start and end of their reasons. If the assessment is missing or `[omitted]` hides a measurement, check `telar query improvement-history PROJECT --json` before claiming a gain.

Long excerpts show the start and end with `[omitted]` between them. If a cut would split a word containing a number, the worker drops that whole word. This keeps a count such as `141` from appearing as `14` and keeps case IDs and line ranges intact. Check the original before treating a missing detail as a gap.

Assignments have a 1,200-character limit and interview replies have a 3,000-character limit. The last two escalation questions get 1,200 characters each. A single question gets all 2,400.

Check the authorization before attributing a mistake. A lead might accept a plan in the first decision and require a prerequisite in the third. For each sampled record, the analyst keeps up to six decisions and shortens the reasons. In the final Retro report, short decisions in the lead's first record leave more room for their reasons. The interview uses the original excerpts. Read the cited fact for further decisions and the complete reasoning.

When adapting `telar case ID --data --json`, copy the top-level `state` and `phase` into `caseState` and `casePhase` after copying the case data. Cancellation can leave a conversation in `talking`. Retro uses the phase to mark that link as `cancelled` when planning the interview and writing the report. If the phase is missing, `talking` alone leaves the result unknown.

A closed escalation can have an empty `decisions` list even when the chief replied. Check `telar case ID --story --json` for the reply before concluding that a request went unanswered. Neither closure nor cancellation establishes approval.

When a builder reported a result, Retro sees its kind, total changed lines and an excerpt of the recorded check. Compare these with the decision that followed. A zero line count can also describe a change to file permissions.

The worker cites the role and fact for visible decisions on linked consultations and escalations. In interview verification it replaces sentences naming those cases with a pointer to the citations. That can omit an accurate sentence too. Check the original decision for its scope. An answered consultation can advise a stop without authorizing any new work.

The worker puts the outcome's elapsed time, recorded subtotal and evidence basis at the start of the Retro summary. The basis matches `report.basis`. With `interview`, the worker received a participant's account. With `partial`, it asked but received no usable account. With `records`, it used the records alone.

The reference worker can interview a builder, reviewer or verifier on a closed seat. For other roles it uses records even when interviews are enabled. For example, compare the options in a lead's escalation with the later decision. Only the escalation tells you what the lead recommended at the time.

When a participant responds, `Interview check` carries the analyst's comparison with the records into the summary the chief reads. The worker keeps the recollection in the interview note. A missing check mentioned only in the interview remains unverified until someone compares the original and delivered artifacts.

Read `Reviews` in recorded order. Each verdict links to its case and answer fact.
The summary keeps the first four and last four verdicts plus the first verdict
from each role. Retro cites those first verdicts in proposals and observations.
An ellipsis marks a gap. Use `retro-window` for the full sequence.
The worker lists up to three recent finding titles with their reading cases
and up to three requests from the lead separately. It shortens titles over
100 characters. In the summary and interview verification, it replaces
analyst sentences citing a review case or verdict fact with a pointer to the
recorded reviews. This can hide a correct sentence. Claims without those
references still need checking against the original reading.
Check CI separately at the time of each verdict. A later green run cannot
establish what the reader knew earlier.

The subtotal includes child work. Coordination outside the outcome and the cost of the Retro itself are separate. Check [investigation spend](#check-spend-before-another-turn) before deciding whether another attempt fits.

On a directed Retro of a withdrawn delivery, compare the last review with the correction. A reviewer can keep the original title while acknowledging a partial fix in the detail. The analyst reads one additional case at most. It includes up to three final details only when the project, outcome, round, revision and finding titles match. If only a title is available, leave the remaining defect unconfirmed.

When participants disagree about who changed the plan, check the consultation and any escalation. The analyst uses the investigating seat to read the last two of each linked to the outcome. It keeps up to two decision records per case and an excerpt of the escalation question. A question shows what someone asked. Check the recorded decision before treating a suggestion as approved. If the record is unavailable, leave attribution open.

The recorded outcome cost includes its child work. Count those shares once and report missing prices as unknown. To measure a whole assignment, also check the area and conversations for shares of coordination turns. Compare their increments after the final turn settles. If other assignments were active, report only the shares you can attribute.

### Reach an idle chief

Add `"investigation-notifier": { manual: true }` to `seating.roles` and run `telar check`. This gives the installation a sender with no model or approval rights. Only enable the sender for a host that can run the matching investigators. Sending a message can start a paid chief turn.

Run one serialized check from the host. Skip unhealthy, paused or busy installations. Select one due row with `notified: 0` for an automated seat. Recheck immediately before sending. Given project `alpha` on area `c-000001`, a Retro message looks like this.

```sh
telar send c-000001 - --as investigation-notifier <<'JSON'
{"to":"chief-of-staff","kind":"investigation-due","payload":{"project":"alpha","repo":"","mode":"retro"}}
JSON
```

For Garden use `mode: "garden"` and the row's repo. A recorded message sets `notified` to 1 for that window. The row stays visible to the chief until the investigation starts. A cancelled run or a withheld message needs attention. Neither should start repeated paid turns. A completed full run starts a new window. See [the decision](../adr/0146-notify-the-chief-once-per-delivery-window.md).

## Learn from a turn while delivery continues

To also suggest individual turns that showed signs of difficulty, replace `retro: true` with this setting.

```ts
const projectPolicy = {
  retro: { participation: "friction" },
} as const;
```

Run these queries in order on a normal chief pass. Give delivery priority. If a full Retro is due, run it first.

```sh
telar query improvements-due --json
telar query retro-participations --json
```

The second query suggests the oldest eligible turn per project after area opening. It looks for failures, limits, questions, waits, escalations, reopens and turns with no recorded action. Treat these as leads. A reviewer who researched an issue without answering may have a good reason. Use `"all"` to include routine work. Only turns attributable to an outcome qualify. The query skips investigator and User seats and additional cost records.

Check the suggested area, project, outcome and work fact against the trail. Confirm manual coverage and repeat the query immediately before the chief submits the row's `answer` on its `case`. An active Retro suppresses suggestions for the project. Once examined, the same turn and outcome pair drops out. A shared seat can have worked on two outcomes in one turn. These checks guide the chief and do not lock the queue.

The investigator reads `telar query retro-window alpha OUTCOME --limit 0 --json`, locates `targetWork` in the turn list and follows [the interview procedure](../../skills/guild/improvements.md#retro). A completed report records what the participant could see, what the assignment required and what the project provided. If isolated continuation is unavailable, use records and identify the gap. A schedule or interview permission alone cannot start a session.

For a specific turn, the worker puts the turn's cost share and the subtotal of earlier work records in the summary the chief reads. The last two earlier entries identify the roles and charges already included in that subtotal. For example, if the records show $3 before the selected turn, $1 for it and $2 later, the final $6 already includes all three. A missing price makes the earlier subtotal unknown. When there are no earlier records the summary says so.

The analyst also receives the turn's result. Turns can overlap. Check which charges were recorded before the decision and what the participant could see before judging a budget decision. Use [the investigation cost](#check-spend-before-another-turn) for shared coordination.

### Interview a participant

A full project Retro looks first for work that still needs a review.
Both a full Retro and a review of one outcome without a new question reuse
a completed interview for the same project, outcome and builder turn.
The worker cites the earlier case and uses its summary as `records`. When
the chief supplied a later conclusion, Retro receives it separately so it
can check corrections against the evidence. Each excerpt keeps up to
1,200 characters. Open the earlier case to check omitted details.
A partial interview, an ambiguous outcome or a different turn leaves the
question open. For a new question about the same turn, request a focused Retro.

When a later result changes the assessment, cite the earlier Retro case in
the focused question to reuse its interview. The worker checks visible,
closed reports for the same project, outcome and participant turn. A match
supplies the earlier summary as records and skips both question planning
and the interview. Without a match, the usual interview policy applies.

Retro includes interviews by default. When the record leaves a decision
unclear, the investigator proposes one question. Before asking it,
the operator checks that the seat is closed and the entire native session
can be used. The work fact identifies that session. Later turns can influence
the answer, including work on other outcomes.

Describe the choice in terms the participant saw. For example, ask “How did
you compare the two runs before submitting the change?” Keep case and
fact IDs in the evidence. If the proposed question still contains a trail ID,
the worker asks about the evidence and uncertainty at each attempt instead.
The planner sees the verdicts. The report also gets the findings,
the lead's correction requests, escalation details and withdrawal reason so
it can check the answer. Keep those details out of the question you
send to the chief if you want to test unaided recall. Check the original
work records before claiming a tool was unavailable during the task.

Run from the operator shell on the installation host. Substitute the seat and
work fact from the same row of the investigation window.

```sh
printf '%s\n' 'What told you the work was ready?' | telar interview s-000012 f-000345 - --json
```

Use the same pair for follow-ups. Each question can cost money. The private
continuation stays on the host. Check [Telar's interview requirements](https://github.com/aitoroses/telar/blob/main/docs/reference/cli.md#telar-interview)
for supported clients, storage and isolation.

Compare the returned `recollection` against the record. For example, if
the participant remembers waiting for a handoff, check the assignment,
branch ownership and message times before attributing a delay. Record a
redacted `InterviewNote` with that verification. When the client is
unavailable or the seat is still active, keep going with records and
identify the missing evidence. Delivery never waits for the interview.

## Test an instruction before adopting it

Suppose reviewers keep reopening changes that already passed a required check. Compare the old instructions with a version that points to the exact evidence. Include a change where the check passed on the wrong revision. A reviewer who accepts both has missed the distinction.

Follow the [comparison procedure](../../skills/guild/improvements.md#compare-one-change). Retro can record an existing comparison. Garden can also test a change in isolation. Keep paid experiments outside the normal checks. Before proposing anything, the investigator can answer `Trial` once per pair, up to 12 times.

```json
{
  "_tag": "Trial",
  "key": "review.revision",
  "revision": "abc1234",
  "task": "Review the passing check from the previous revision",
  "change": "Ask the reviewer to compare the two revisions",
  "expected": "Request evidence for abc1234 and explain the mismatch",
  "baseline": { "grade": "miss", "reason": "Accepted the earlier run" },
  "candidate": { "grade": "match", "reason": "Requested the missing run for abc1234" },
  "evidence": [{ "kind": "pr", "id": "42", "title": "Original check and both review results" }]
}
```

Use `unknown` for an unavailable result. Each side can include `elapsedMs` and `usd` when known. Read the pairs and their source facts with `telar case CASE --data --json | jq '.data.trials'`. Finish with `Clean` if there is nothing new to propose. A trial stays on this investigation. It neither opens work nor counts as a later delivery.

## Check spend before another turn

Use the Retro or Garden case id, even after the investigation closes.

```sh
telar query investigation-cost c-000002 --json
```

The query follows the run, its approval conversation, improvements and delivery attempts, including reviews and recorded replacements. It counts each visible turn once.

The chief has [permission to supervise installations](https://github.com/aitoroses/telar/blob/main/docs/reference/host.md#multi-instance-supervision-pause-and-resume). If `telar status --all --json` shows only the chief's own instance, the chief can use the installation's cost view instead. Keep the seat identity in place.

```sh
telar query --all investigation-cost c-000002 --json
```

Check that `skipped` is empty and exactly one row matches both `instance` and `run`. Case IDs can repeat across installations. If several instances are registered, the result is ambiguous or the query fails, use the local query above. Never combine rows across instances.

The chief may open a run during a turn recorded against the area alone. The query looks for the chief's answer in the batch that created the run. If exactly one visible turn by that seat served the area and covered the answer time, the query includes its full price in `wholeTurnsUsd`. It counts as a shared turn. Only work assigned to the run contributes to `linkedUsd`, which can remain null. If the match is ambiguous, allow for the uncounted preparation before spending more.

If `turns` is zero, run `telar case c-000002 --json` and check `cost`. A seat can see a case while its query sees no work records. For example, the case can show two turns and one missing price while the query returns zero turns and null amounts. Report the case subtotal with its limits. Leave the investigation total unknown until someone with a complete view can verify it. A zero count alone cannot establish that the work was free.

To see who did the work, run one query after the closing turn settles.

```sh
telar query investigation-cost c-000002 --fields run,investigatorUsd,chiefUsd,otherUsd,wholeTurnsUsd,unknownTurns,sharedTurns
```

- `investigatorUsd` covers the Garden or Retro worker, including any priced interview.
- `chiefUsd` covers the chief's whole turns, including a uniquely matched opening.
- `otherUsd` covers all other roles, including delivery and review.

These columns split the visible whole turns by the role at the time of each turn. Each group needs at least one turn and a complete price for every turn in that group. A missing role makes all three amounts unknown. A null value can therefore mean missing evidence or no turns. Only a recorded zero establishes a free turn. The known part of an incomplete interview still contributes to the existing subtotals.

A case subtotal can include several roles. For example, Garden spends $0.10 on a report and the chief spends $0.80 accepting it on the same case. Report $0.90 for the case. Attribute $0.10 to Garden only if you can see the individual charges. If the closing turn is still running, say that its price is pending.

Suppose one $4 turn serves the area, Garden, the approval and a delivery. The three linked cases account for $3 in `linkedUsd`. The full turn costs $4 in `wholeTurnsUsd`. Reserve for the full turn when checking headroom. It can include other work. Adding the two amounts, adding the delivery budget's spend or summing whole turns across runs can count work twice.

`sharedTurns` counts turns that also served cases outside the run. `unknownTurns` counts turns without a complete price. If the analyst reports $0.25 and the interview has no price, the query includes $0.25 in the subtotal and counts one unknown turn. A full turn price takes precedence over the analyst amount. Both amounts stay null when no price is available.

Report a subtotal while work is running or prices are missing. A failed investigation can include charges for rejected calls. Count those charges against the budget before deciding whether to retry. Include the final coordination turn once it finishes. Check separately for work that touched only the area, such as preparation before a run opened.

## Decide and measure

You can ask for a report without starting a delivery. For a report-only request, the chief records why it is declining additional work and closes the review conversation. The proposals stay in `improvement-history`. Say explicitly if you want to keep a decision open.

After declining every proposal, run `telar query improvements PROJECT`. A `review` row points to the conversation that is still open. Check that conversation for unresolved questions or a request to keep it open. If everything is settled, answer `CloseRequest` on that conversation in the same turn. The row disappears when the conversation closes. The original decision stays on the investigation. A review never grants approval or starts a delivery.

Before approval, check what each claim needs and how the team can prove it. Keep required checks. For instance, a scenario can prove the arithmetic for partial prices. A populated CLI example can prove that a reader sees the right field. If the task requires both in one run, first verify that the fixture can produce those prices. If that path is missing, explain the gap before ordering design.

Check the current contract too. A view may already calculate six fields. Telar 6.60.0 accepts at most four default columns in `show`. You can still inspect all six for one investigation with this command.

```sh
telar query investigation-cost c-000002 --fields run,turns,unknownTurns,sharedTurns,linkedUsd,wholeTurnsUsd
```

If `turns` is zero, the reader has no visible work records for this run. Check the [case subtotal](#check-spend-before-another-turn) before drawing conclusions. Selecting fields preserves the reader's access.

A clean run ends without a decision. Otherwise the chief brings the findings to a [ritual](../learn/work-and-roles.md#conversations-and-topics). Approve specific proposals, decline with a reason or defer until named cases end. For example, approve just the input check and ask whether invalid inputs still reach review over the next ten comparable changes.

```sh
telar query improvements alpha
telar query improvement-history alpha --json
```

The first query shows pending work. The second connects each proposal to its decision and any delivery and assessment. For an accepted change, follow its [outcome](../learn/work-and-roles.md#outcomes-and-orders). After delivery, check the [improvement](../learn/measures-and-health.md#improvements) for evidence of benefit, regression or an inconclusive result.

In `improvement-history`, `decision` identifies the chief’s first answer to the proposal. The `reason` can change. For example, the chief can accept a proposal to speed up a check, then stop delivery when the measured gain falls within normal variation. The row can show the original acceptance alongside the reason for stopping.

To check the original answer, open the investigation with `telar case <run> --data --json`. In `data.decisions`, find the entry with the same `proposal` and a `fact` equal to the history row’s `decision`. Read that entry’s `disposition` and `reason`. The first answer may have been a deferral. A problem key can recur across runs.

For several Garden investigations, fetch just the fields you need from the same installation. Replace `team` with its instance name. Use `--protocol retro` for Retro.

```sh
telar cases -i team --all --protocol garden --flat --limit 0 --fields case,project,decisions --json
```

The selected fields appear directly on each row. Match `project` and `case` to the history row’s `project` and `run` before checking `decisions`. If a match is missing, leave the original answer unknown.

If work stopped, find the attempt in `cancelledOutcomes`. Name its case in your question to bring the proposal and its current status into Retro or Garden. Only the current attempt appears in `outcome`. Check the cancellation in `retro-window` for the reason that particular attempt stopped.

Check each new sample against the signal. For example, a review with zero missed checks can be one observation toward a three-review criterion. Record the evidence even when Retro has no new proposal. If the sample lacks the relevant check or its result, explain the gap in the Retro summary and leave the count unchanged.

For a signal about a first verdict, read `verdicts` in `retro-window`. The entries follow the order of recorded answers, even when timestamps tie. Find the first entry whose `reader` matches the role in the signal. Its `round` identifies the build and its `fact` links to the verdict. A later approval can follow a reopening. Check which evidence was available at each step.

For example, suppose a verifier accepted an aggregate check in four rounds of one delivery. To measure the first verifier decision per delivery, use only the first of those four decisions for the baseline. A later delivery with only a reviewer provides no verifier sample. If the criterion applies across roles, report which roles contributed and limit the conclusion to those observed.

The report can include details from the last reading that raised a finding. If a later reading passed without findings, look for `reviewedHead` next to the earlier detail. It identifies the revision that the finding describes. Even when the commit stayed the same, a later round may have supplied a missing measurement. Check that round before treating the finding as unresolved.

Before counting a sample in `improvement-history`, check its `retro` and the chief’s `conclusion` for corrections. The original observation stays intact. A null conclusion means there is no report to compare.

When a lead asks whether to stop before `Go`, the chief first checks the decision against the approval terms. If those terms require stopping a shaped outcome, the chief runs `telar withdraw <outcome> --reason "<decision and evidence>"` and verifies the cancellation. This also cancels the open escalation. Sending `CloseRequest` alone would return the work to the lead, who cannot withdraw the outcome. If that happened, the chief checks the parent and finishes the withdrawal.

After withdrawal, the query shows `revisit` on the improvement. Check the original decision and the withdrawal reason. With User evidence authorizing delivery, the chief can answer `RetryDelivery` once. The replacement keeps the same scope, budget and review allowance. Otherwise answer `EndUndelivered` with the reason. A second withdrawal leaves only that last option. The trail preserves both attempts.

If you know which cases will supply missing evidence, use `Inconclusive` with those cases. Otherwise the chief can answer `AwaitEvidence` with a reason. The improvement remains visible as `observing` without an outstanding turn. Later Retros use `Observe` to attach evidence. Both queries show the latest observation per comparable outcome once the Retro closes. Only completed outcomes in the same project that started after delivery qualify. The chief checks comparability and the original criterion before recording `Effective`, `Ineffective` or `Regression`. An observation never approves a change.

For example, if two reviews caught the same missed check, reuse the problem key from the history. Have Garden reproduce a past failure and a good change in isolation. Try wiring the check into the standard verification command and trimming the [repository instructions](../learn/configuration-and-seating.md#repository-instructions) to a pointer. Ask a contributor to find and run the check from a clean checkout. After an approved change lands, compare extra review rounds for the same problem across equivalent changes. Leave the result inconclusive until there is enough evidence.
