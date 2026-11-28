# T8 Design: The Full Outcome

## 1. Goal and Binding Decisions

An outcome runs from order to closed: design, shaped, building with the proof written beside it, result, three blind readings, one answer from the lead, merging, released, seen and closing. It has at most two reopen rounds, a size judgment above 1,000 lines, a merge gate on one head, and a close that refuses a regression. Triage picks the protocol by complexity among those the project allows. Stories 12–19 and 21–23.

Depends on T7 (judgments), telar T8a (`children.where`, `ended-in`, `byField` fields, a bound resolved by its `bound-reached` step) and telar T7a (computed checks, `$cause`). The [README](README.md#order) gives the pin of each PR.

- The flow, three blind readings, the verifier writing the proof from the order, at most two reopen rounds then a conversation, and pruning in the flow ([ADR 0009](../adr/0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md)).
- A merge needs green CI and three ready readings on the same head. The merge's authorization is a class ([ADR 0010](../adr/0010-a-merge-needs-green-ci-and-three-readings-on-the-same-head.md)).
- Seen is a production check or a judgment with evidence. A project with neither ends at released with an explicit decision ([ADR 0011](../adr/0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md), [ADR 0043](../adr/0043-a-project-is-production-ready-when-one-of-its-repos-has-a-production-check.md)).
- Nothing measured may get worse at close, unless a decision with its class allows it ([ADR 0012](../adr/0012-each-repo-keeps-its-ideal-and-nothing-measured-may-get-worse.md)).
- Above 1,000 changed lines, std's judgment "Can this be reviewed as one?" (one or split) runs, and split opens child outcomes ([ADR 0051](../adr/0051-a-change-above-1000-lines-is-judged-for-a-split.md)). It runs on the design's estimate first and on the result again.
- Readings are blind: their case and its parent ([ADR 0027](../adr/0027-a-seat-sees-its-case-its-parents-and-its-children.md)).
- Projects declare allowed protocols and triage picks one ([ADR 0006](../adr/0006-a-project-is-a-configuration-file-built-from-composable-kinds.md)). Q4 in the [README](README.md) covers the second protocol.

## 2. Data Shapes

`modules/messages` (answers, each a closed tagged union per state and role):

```ts
const Head = Schema.NonEmptyString.pipe(Schema.brand("Head"));     // a commit id, carried in fields, never in prose
const ChangedLines = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

Order       // T5's Order with `subtraction` now required: personText(300, "What this change removes or simplifies")
Design      = { summary: PersonText; removes: PersonText; plan: NonEmptyArray<{ title: PersonText; estLines: ChangedLines }>;
                estimatedLines: ChangedLines }
Result      = { repo: RepoId; head: Head; changedLines: ChangedLines; removedLines: ChangedLines }
ProofWritten = { scenarios: NonEmptyArray<StdTypedRef> }                       // verifier, from the order
ShapeReading = Ready { findings: Finding[] }
             | Reopen { findings: NonEmptyArray<Finding> }                                  // architect
ProofReading = the same two variants, each with ran: NonEmptyArray<StdTypedRef>               // verifier
BreakReading = the same two variants, each with                                               // reviewer
               testFindings: { test: StdTypedRef; kind: "duplicate" | "forbidden-state"; reason: PersonText }[]
Finding     = { title: PersonText; detail: PersonText; evidence: StdTypedRef[] }
LeadAnswer  = Accept {} | Reopen { findings: NonEmptyArray<Finding> } | LoopEscalation { question: PersonText }
            | Go {} | Merge {} | EndAtReleased { reason: PersonText }
            | Close { prune: PersonText } | CloseDespiteRegression { measure: NE; reason: PersonText }
            | SplitPart { title: PersonText; doneWhen: PersonText } | SplitDone {} | AbandonParts { reason: PersonText }
            | RetrySeen {} | LeadEscalation (T5)
```

A reading that asks to reopen always carries a finding, because `Reopen` requires a non-empty array. No validator is needed. No answer names a head: telar refuses answer-derived check arguments (`need.check.answer-arg`), so the head lives only in case data. `result` records it, each reading child is opened with it, and `merge` checks CI on `$field.head`. A reading is of its round's head by construction, and a merge cannot name another one.

Case data for `outcome` (field table, T5 pattern). Caller fields: `project`, `title`, `doneWhen`, `subtraction`. Engine fields:

| Field                          | Source                                                             | Notes                                                                |
| ------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `governingDecisions`           | parent effect                                                      | as T5                                                                |
| `plan`, `estimatedLines`       | `record-data` `$answer.plan`, `$answer.estimatedLines` on `design` | top-level, because checks and child data read only top-level fields  |
| `repo`, `head`, `changedLines` | `record-data` from `Result`                                        | `head` is set only by `result`, so it cannot move while readings run |
| `round`                        | `record-data` `$cause.fact` (T7a) on `design` and on `result`      | unique per round, even when a head repeats                           |
| `seenAttempt`                  | `$field.round` on `judge-seen`, `$cause.fact` on `retry-seen`      | one value per seen judgment                                          |
| `requireDesignReview`          | `byField: project` from config                                     | T8a                                                                  |
| `seenBy`                       | `byField: project`, from `seenPath(project)` below                 | T8a                                                                  |
| `sizeLimit`                    | literal 1000                                                       | ADR 0051                                                             |

`seenPath(project)` below | T8a |
| `sizeLimit` | literal 1000 | ADR 0051 |

`seenPath(project: AdmittedProject): "check" | "judgment" | "none"` in `modules/config` switches exhaustively on the admitted values. `productionReady: false` gives `none`, whatever the repos declare (ADR 0043: the project's flag decides). Otherwise, a repo whose `productionCheck` is `Endpoint` or `LogQuery` gives `check`, and a project whose only live checks are `AgentJudgment` gives `judgment`. A project mixing both gives `check`, because one live production check is enough (ADR 0043). That last rule is Q6 in the [README](README.md).

States and steps of `outcomeProtocol({ name, design })`. `name` is the protocol's own name, and every self-reference (a split's parts, the join) uses it, so `outcome-next` opens `outcome-next` parts. `outcome-light` is the protocol generated with `design: false`, without `designing`, `design-*` and `shaped`. Every reading need is `children(reading, ..., where round = round)`, and every size or seen judgment need filters `where subject = <its occurrence field>`. `<self>` below is `name`.

| Step                                   | From → To                                             | Needs                                                                                                                              | Effects                                                                                                                                                    |
| -------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start`                                | `ordered → designing`                                 | none                                                                                                                               | none                                                                                                                                                       |
| `design`                               | `designing → design-sizing`                           | builder `Design`                                                                                                                   | record `plan`, `estimatedLines`, `round`                                                                                                                   |
| `design-fits` / `design-too-big`       | `design-sizing → design-gate` / `design-size-judging` | computed `compare(estimatedLines le/gt sizeLimit)`                                                                                 | on too-big, open `judgment:design-size` with `input: $field.plan`, `subject: $field.round`                                                                 |
| `design-one` / `design-split`          | `design-size-judging → design-gate` / `splitting`     | `children(judgment:design-size, ended-in settled-one / settled-split, where subject = round)`                                      | none                                                                                                                                                       |
| `review-design` / `skip-design-review` | `design-gate → design-review` / `shaped`              | computed `compare(requireDesignReview eq true / false)`                                                                            | on `review-design`, open the architect `reading` with `round`                                                                                              |
| `design-reviewed` / `design-reopened`  | `design-review → shaped` / `designing`                | architect `reading` `ended-in ready` / lead `Reopen` with the reading `ended-in reopen`; `design-reopened` is bounded by `reopens` | none                                                                                                                                                       |
| `go`                                   | `shaped → building`                                   | lead `Go`, authorization `go`                                                                                                      | open `proof` child for the verifier with the order's fields                                                                                                |
| `result`                               | `building → result-sizing`                            | builder `Result`; `children(proof, ended-in written)`                                                                              | record `repo`, `head`, `changedLines`, `round`                                                                                                             |
| `fits` / `too-big`                     | `result-sizing → reading` / `size-judging`            | computed `compare(changedLines le/gt sizeLimit)`                                                                                   | on fits, open three `reading` children with `head` and `round`; on too-big, open `judgment:result-size` with `input: $field.head`, `subject: $field.round` |
| `review-as-one` / `split`              | `size-judging → reading` / `splitting`                | `children(judgment:result-size, ended-in settled-one / settled-split, where subject = round)`                                      | as `fits` / none                                                                                                                                           |
| `split-first-part`, `split-part`       | `splitting` / `parts-open → parts-open`               | lead `SplitPart` (bounded by `maxSplitParts`)                                                                                      | open child `<self>`                                                                                                                                        |
| `split-done`                           | `parts-open → waiting-parts`                          | lead `SplitDone`. Only `parts-open` offers it, so a split always opens a part                                                      | none                                                                                                                                                       |
| `parts-done`                           | `waiting-parts → closed`                              | lead `Close`; `children(<self>, ended-in closed, allowEmpty: false)`                                                               | record `prune`. Each part passed its own no-regression close                                                                                               |
| `parts-abandoned`                      | `waiting-parts → abandoned` (final)                   | lead `AbandonParts { reason }`; `children(ended)`                                                                                  | record the reason. A cancelled part can only end here, never in `closed`                                                                                   |
| `accept`                               | `reading → merging`                                   | lead `Accept`; readings `ended-in ready`                                                                                           | none                                                                                                                                                       |
| `reopen`                               | `reading → building`                                  | lead `Reopen`; readings `ended`; bound `reopens`: `max: maxReopenRounds` (`byField: project`), `onLimit: lead`                     | none                                                                                                                                                       |
| `loop-escalation`                      | `reading` or `design-review` → `escalated`            | lead `LoopEscalation`; `bound-reached { bound: reopens }`                                                                          | open `conversation` for chief of staff, `escalationQuestion: $answer.question`                                                                             |
| `merge`                                | `merging → released`                                  | lead `Merge`; check `ci.green { repo: $field.repo, head: $field.head }`; readings `ended-in ready`; authorization `merge`          | none                                                                                                                                                       |
| `await-seen-check`                     | `released → seen-checking`                            | `seenBy = check`. The lead owes only an escalation there, never `EndAtReleased`                                                    | none                                                                                                                                                       |
| `seen-by-check`                        | `seen-checking → seen`                                | check `production.seen { project, head }`                                                                                          | none                                                                                                                                                       |
| `judge-seen`                           | `released → seen-judging`                             | `seenBy = judgment`                                                                                                                | record `seenAttempt = $field.round`; open `judgment:seen` with `input: $field.head`, `subject: $field.round`                                               |
| `seen-by-judgment` / `seen-refused`    | `seen-judging → seen` / `seen-waiting`                | `children(judgment:seen, ended-in settled-yes / settled-no, where subject = seenAttempt)`                                          | none. No new judgment opens by itself                                                                                                                      |
| `retry-seen`                           | `seen-waiting → seen-judging`                         | lead `RetrySeen {}`                                                                                                                | record `seenAttempt = $cause.fact`; open `judgment:seen` with `input: $field.head`, `subject: $cause.fact`                                                 |
| `end-at-released`                      | `released` or `seen-waiting` → `closing`              | lead `EndAtReleased`; from `released` also `seenBy = none`                                                                         | record the reason                                                                                                                                          |
| `to-close`                             | `seen → closing`                                      | none                                                                                                                               | none                                                                                                                                                       |
| `close`                                | `closing → closed`                                    | lead `Close`; check `health.no-regression { repo, head }`; children ended                                                          | record `prune`                                                                                                                                             |
| `close-despite-regression`             | `closing → closed`                                    | lead `CloseDespiteRegression`; authorization `accept-regression`; children ended                                                   | record the decision                                                                                                                                        |

telar computes a step's effects from one snapshot of the case data, so no step reads a field it writes in the same step: `judge-seen` and `retry-seen` give the child the value they record from its source (`$field.round`, `$cause.fact`), and both pass `seen`'s typed input, the head. `escalated` ends once its conversation ends (`children(conversation, ended)`, step `escalation-ended`, `escalated → escalation-closed`, a final state distinct from `closed`). With the `reopens` bound reached, T8a resolves it through `loop-escalation`, the bound's declared `bound-reached` step, and not through T5a's `BoundResolution`. `maxReopenRounds` is `Int 1..2` in the configuration schema, so admission refuses 3 (ADR 0009), and the T4 fixture's area override of 3 becomes 1.

Conditions on a field, such as `seenBy = check` or `requireDesignReview` is false, are computed `compare` checks. Checks named `ci.green`, `production.seen` and `health.no-regression` are world checks. In scenarios they arrive as `world-event` inputs, and the real sources are T13 and T14. `escalate` (`LeadEscalation`, from T5) stays a bounded self-loop on every state where the lead answers.

Child protocols: `reading` (`reading → ready | reopen`, one answer step per reader role, `roleViews` blind for architect, verifier and reviewer), `proof` (`writing → written`, verifier, blind), `triage` (below).

Triage (story 21): `order-outcome` in `conversation` opens `triage` with the order's fields. `triage` opens `judgment:triage` (options `light`, `full`), then opens the protocol the table picks and ends when that child ends. `allowsLight` and `allowsFull` are `byField: project` fields projected from the project's `protocols` list.

| Judgment | Project allows       | Opens                                                     |
| -------- | -------------------- | --------------------------------------------------------- |
| `light`  | `outcome-light`      | `outcome-light`                                           |
| `light`  | only `outcome`       | `outcome`                                                 |
| `full`   | `outcome`            | `outcome`                                                 |
| `full`   | only `outcome-light` | a `conversation` for the chief of staff with the question |

## 3. Module Map

```text
modules/messages/lib/outcome-answers.ts  Design, Result, readings, LeadAnswer, Finding, Head
modules/protocols/lib/outcome.ts         outcomeProtocol({ design: boolean }) → outcome and outcome-light
modules/protocols/lib/reading.ts         reading and proof protocols
modules/protocols/lib/triage.ts          triage protocol and the table above
modules/protocols/lib/sizing.ts          sizingStates(prefix, field), used twice (design and result)
modules/protocols/lib/classes.ts         go, merge, accept-regression (non-reserved; lead authorized by default)
modules/protocols/lib/guild.ts           byField projection of requireDesignReview, seenBy, allows*, maxReopenRounds; nextInstallation until PR 5
modules/config/lib/seen-path.ts          seenPath(project)
modules/scenarios/lib/outcome-template.ts  driveOutcome(scripted seats, stop at state), used by stories 3–5 and 12–23
```

## 4. Boundaries

| Boundary                  | Single source of truth                                    | Single decode path                                                     | Conformance test                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Config → projected fields | `AdmittedGuildConfig`                                     | `guildInstallation` only, through `seenPath`. No protocol reads config | `seen-path.test.ts`: the five cases (not ready, Endpoint, LogQuery, AgentJudgment only, mixed); `guild-spec.test.ts`: changing `productionReady` changes `casesHash` |
| Answers                   | Effect Schemas above, lowered                             | telar's `check_answer`                                                 | Scenario negatives: `Reopen` with no finding refused at `/findings`                                                                                                  |
| World checks              | `checks` declared in the spec, with their `input` schemas | `world-event` decoding in telar                                        | A `ci.green` for another head does not satisfy `merge`                                                                                                               |

## 5. Invariants as Types

| Type or rule                                                                                                        | Invariant shown in the sketch                                                                             | Failure it rules out                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `Reading*` as `Ready` or `Reopen` with `NonEmptyArray<Finding>`                                                     | A reopen always says why                                                                                  | A reopen nobody can act on                                                                                                |
| `head` written only by `result`, copied into each reading at open                                                   | Readings and merge see one head per round                                                                 | A head that moves while readings run (protocol half of [ADR 0054](../adr/0054-a-rule-that-matters-is-held-by-a-power.md)) |
| `round` from `$cause.fact`, and every reading need `where round = round`                                            | Only the current round's readings count, even in rounds `a → b → a`                                       | A merge on an older round's readings, or a round blocked by them                                                          |
| `Merge {}` names no head; `ci.green` takes `$field.head`                                                            | The merged head is the read head                                                                          | Merging a head other than the read one                                                                                    |
| Size and seen judgment needs filter `where subject = <occurrence>`; `parts-done` needs every part `ended-in closed` | A judgment counts only for its own occurrence, and only parts that passed their close gate end the parent | An earlier verdict deciding a later gate, or a cancelled part read as done                                                |
| `design-gate` and `result-sizing` exits are computed only                                                           | Each entry into review opens its reading in the step that enters                                          | A review gate waiting on a child nobody opened                                                                            |
| `result` needs `proof ended-in written`                                                                             | The proof exists before any result                                                                        | A proof written from the code                                                                                             |
| `Order.subtraction` and `Design.removes` required                                                                   | Every order and design states what it removes                                                             | Pruning left out of the work                                                                                              |
| `BreakReading.testFindings` key required, may be empty                                                              | The reviewer answers about tests every time                                                               | Tests never questioned                                                                                                    |
| `seenBy` from `seenPath`, an exhaustive switch on admitted tags                                                     | Exactly one path out of `released`, the one the project's checks support                                  | An AgentJudgment-only project owing a world check                                                                         |
| `maxReopenRounds: Int 1..2`; `reopens` resolved by `loop-escalation`                                                | The third reopen is refused and only `loop-escalation` is owed                                            | Endless review loops, or a third reopen stuck on `BoundResolution`                                                        |

Threat model: honest mistakes in guild and team code. A builder's push grant while readings run is T12's (the git power half of [ADR 0054](../adr/0054-a-rule-that-matters-is-held-by-a-power.md)).

## 6. Cross-Repo Contracts

| Contract                                                                                   | Owner                                     | Here                           |
| ------------------------------------------------------------------------------------------ | ----------------------------------------- | ------------------------------ |
| `children.where`, `ended-in`, `byField` fields, bound resolved by its `bound-reached` step | telar (T8a)                               | outcome, triage, merge         |
| `$cause.fact`, deciding states (`NO_DECISION`)                                             | telar (T7a)                               | `round`, `design-gate`         |
| Computed `telar.std/compare/1`                                                             | telar (T7a)                               | sizing, merge                  |
| `ci.green`, `production.seen`, `health.no-regression` check names and args                 | guild (this ticket), declared in the spec | world sources later (T13, T14) |
| `design-size`, `result-size`, `seen`, `triage` questions                                   | guild (T7's `GUILD_QUESTIONS`)            | outcome, triage                |

## 7. Size Plan

About 4,400 changed lines in 5 PRs. Generated files: none committed ([ADR 0051](../adr/0051-a-change-above-1000-lines-is-judged-for-a-split.md#generated-files-count-apart)).

T5's `outcome` stays installed, and stories 3–5 keep running against it, until PR 5. PRs 2 to 4 build the new protocol as `outcomeProtocol({ name: "outcome-next", design: true })`, installed only by `nextInstallation(config)`, a test installation the new scenarios start from. Its parts are `outcome-next` too, so no new scenario touches T5's protocol. It runs in pinned `telar scenario run` like any other. PR 5 is the switch: `outcome-next` becomes `outcome` in `guildInstallation`, T5's protocol is deleted, and stories 3–5 are regenerated in the same PR.

| PR  | Scope                                                                                                                                                | Est. lines | Proof on its own                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------: | --------------------------------------------------------------------------------------------------- |
| 1   | Lowering of `where`, `ended-in`, `byField` fields; `reading`, `proof` protocols; classes; `seenPath`, `maxReopenRounds: Int 1..2`, config projection |       ~750 | `seen-path.test.ts`; spec tests of the lowering and the two child protocols                         |
| 2   | Outcome answers; `outcome-next` from `ordered` to `reading` with the design gate and both sizings; `nextInstallation`; `outcome-template.ts`         |       ~950 | Stories 13, 16, 22. Scenarios stop at `reading`, the only state not yet exited                      |
| 3   | `reading` to `closed`: accept, reopen rounds, loop escalation, merge gate, seen paths, close and close-despite-regression                            |       ~950 | Stories 12, 14, 15, 17, 18, 19                                                                      |
| 4   | Design review reopen, split path, `parts-done` and `parts-abandoned`; reviewer test findings; story 23; the remaining edges                          |       ~850 | Story 23; a split whose parts end lets the parent close; an architect reopen returns to `designing` |
| 5   | The switch; triage, `outcome-light`, `allows*`; `order-outcome` opens `triage`; stories 3–5 regenerated through the template                         |       ~900 | Story 21; T5's stories 1–7 green against the new `outcome`                                          |

## 8. First Failing Tests

1. `guild/story-17-merge-other-head-refused`: readings ready on head `a`, `ci.green` observed only for head `b`, `Merge` refused (`UNSATISFIED_NEED`); `ci.green` on `a` then admits it. A `Merge` payload with a `head` key is refused at `/head` (PR 3).
2. `guild/story-17-rounds-a-b-a`: round 1 on `a` ends with a reopen, round 2 on `b` with a reopen, round 3 on `a` with three ready readings; `accept` and `merge` are admitted (PR 3).
3. `guild/story-15-third-reopen-goes-to-conversation`: two reopens pass, the third is `BOUND_REACHED`, the lead then owes `LoopEscalation` and not `BoundResolution`, and it opens a conversation (PR 3).
4. `guild/story-13-proof-before-result` (PR 2).
5. `guild/story-16-large-design-one-review`: a 1,200-line design on a project with `requireDesignReview`, the size judgment settles `one`, and the architect's reading opens on entering `design-review` (PR 2).
6. `guild/story-18-seen-by-check` and `guild/story-18-seen-by-judgment`: an Endpoint project reaches `seen` on a `production.seen` world event; an AgentJudgment-only project reaches `seen` on a judgment with evidence, and the same answer without `evidence` is refused at `/evidence` (PR 3).
7. `guild/story-19-regression-blocks-close`: `health.no-regression` not ok, `Close` refused; `CloseDespiteRegression` by the lead without the class refused, with the class accepted (PR 3).
8. `guild/story-14-blind-readings`: the verifier's view holds its reading and the outcome, and not the architect's reading (PR 3).
9. `guild/story-23-split-parts-end`: `split` opens two parts whose protocol is `outcome-next`; a part's `Close` is refused while `health.no-regression` is not ok; both parts then close, and `parts-done` closes the parent (PR 4).
10. `guild/story-16-design-one-result-split`: a 1,200-line design whose `design-size` judgment settles `one`, then a 1,500-line result whose `result-size` judgment settles `split`; the earlier `design-size` child does not count for the result gate (PR 4).
11. `guild/story-23-cancelled-part`: one part cancelled and one closed; `parts-done` is refused (`UNSATISFIED_NEED`), and `AbandonParts` ends the parent in `abandoned` (PR 4).
12. `guild/story-18-seen-retry`: a seen judgment settles `no`, the outcome waits in `seen-waiting` with no new judgment open, the lead's `RetrySeen` opens a second, it settles `yes`, and the outcome reaches `seen` (PR 3).
13. `guild/story-18-seen-abandoned`: after `no`, the lead answers `EndAtReleased`, the outcome reaches `closing`, and no further `judgment:seen` opens (PR 3).
14. `guild/story-21-triage-picks-allowed-protocol`: all four rows of the triage table (PR 5).

## 9. Out of Scope

- Actions on the world: opening the PR, merging, deploying. The merge here is the authorized decision. The git power that performs it and refuses a non-fast-forward push is T12's.
- Cross-repo outcomes (T15). The health round after close (T14). Runnable reproductions on findings ([ADR 0009](../adr/0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md#findings-carry-a-reproduction)), not built here.

## 10. Binding Builder Requirements

From design review round 3. Each is binding and proved by its named test.

| Requirement                                                                                                                                                                                                                                         | Test                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| An escalated part is not a done part. `escalation-ended` ends in `escalation-closed`, never in `closed`, so `parts-done` (every part `ended-in closed`) refuses a parent whose part ended through escalation, which skipped the no-regression close | `guild/story-23-escalated-part-is-not-done`: after the part's escalation conversation ends, `parts-done` is refused (PR 4) |
| Under telar's deciding-state `select_step` replay rule, `triage` must always have one holding exit: `admitGuildConfig` requires every project's `protocols` to allow at least one of `outcome` or `outcome-light` (`allowsLight \|\| allowsFull`)   | Config admission negative test refusing a project that allows neither `outcome` nor `outcome-light` (PR 5)                 |
