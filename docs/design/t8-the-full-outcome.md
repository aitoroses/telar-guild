# T8 Design: The Full Outcome

## 1. Goal and Binding Decisions

An outcome runs from order to closed: design, shaped, building with the proof written beside it, result, three blind readings, one answer from the lead, merging, released, seen and closing. It has at most two reopen rounds, a size judgment above 1,000 lines, a merge gate on one head, and a close that refuses a regression. Triage picks the protocol by complexity among those the project allows. Stories 12–19 and 21–23.

Depends on T7 (judgments), telar T8a (`children.where`, `ended-in`, `byField` fields, `bound-reached` debts) and telar T7a (computed checks).

- The flow, three blind readings, the verifier writing the proof from the order, at most two reopen rounds then a conversation, and pruning in the flow ([ADR 0009](../adr/0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md)).
- A merge needs green CI and three ready readings on the same head. The merge's authorization is a class ([ADR 0010](../adr/0010-a-merge-needs-green-ci-and-three-readings-on-the-same-head.md)).
- Seen is a production check or a judgment with evidence. A project with neither ends at released with an explicit decision ([ADR 0011](../adr/0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md), [ADR 0043](../adr/0043-a-project-is-production-ready-when-one-of-its-repos-has-a-production-check.md)).
- Nothing measured may get worse at close, unless a decision with its class allows it ([ADR 0012](../adr/0012-each-repo-keeps-its-ideal-and-nothing-measured-may-get-worse.md)).
- Above 1,000 changed lines, std's judgment "Can this be reviewed as one?" (one or split) runs, and split opens child outcomes ([ADR 0051](../adr/0051-a-change-above-1000-lines-is-judged-for-a-split.md)). It runs on the design's estimate first and on the result again (lesson 4).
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
ShapeReading = Ready { head: Head; findings: Finding[] }
             | Reopen { head: Head; findings: NonEmptyArray<Finding> }                      // architect
ProofReading = the same two variants, each with ran: NonEmptyArray<StdTypedRef>               // verifier
BreakReading = the same two variants, each with                                               // reviewer
               testFindings: { test: StdTypedRef; kind: "duplicate" | "forbidden-state"; reason: PersonText }[]
Finding     = { title: PersonText; detail: PersonText; evidence: StdTypedRef[] }
LeadAnswer  = Accept {} | Reopen { findings: NonEmptyArray<Finding> } | LoopEscalation { question: PersonText }
            | Go {} | Merge { head: Head } | EndAtReleased { reason: PersonText }
            | Close { prune: PersonText } | CloseDespiteRegression { measure: NE; reason: PersonText }
            | SplitPart { title: PersonText; doneWhen: PersonText } | SplitDone {} | LeadEscalation (T5)
```

A reading that asks to reopen always carries a finding, because `Reopen` requires a non-empty array. No validator is needed.

Case data for `outcome` (field table, T5 pattern). Caller fields: `project`, `title`, `doneWhen`, `subtraction`. Engine fields:

| Field                                    | Source                                                                                                                               | Notes                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `governingDecisions`                     | parent effect                                                                                                                        | as T5                                                                |
| `design`, `repo`, `head`, `changedLines` | `record-data` from `Design` and `Result`                                                                                             | `head` is set only by `result`, so it cannot move while readings run |
| `requireDesignReview`                    | `byField: project` from config                                                                                                       | T8a                                                                  |
| `seenBy`                                 | `byField: project`: `"check"` when a repo has a production check, `"judgment"` when production-ready without one, `"none"` otherwise | T8a, projected by `guildInstallation` from `AdmittedGuildConfig`     |
| `sizeLimit`                              | literal 1000                                                                                                                         | ADR 0051                                                             |
| `lastReadHead`                           | default `""`, set by `reopen`                                                                                                        | a new round must bring a new head                                    |

States and steps (`outcome`; `outcome-light` is the same protocol generated without `designing` and `shaped`):

| Step                                     | From → To                                               | Needs                                                                                                                                                                         | Effects                                                                                         |
| ---------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `start`                                  | `ordered → designing`                                   | none                                                                                                                                                                          | none                                                                                            |
| `design`                                 | `designing → design-sizing`                             | builder `Design`                                                                                                                                                              | record `design`                                                                                 |
| `design-fits` / `design-too-big`         | `design-sizing → design-review` / `design-size-judging` | computed `compare(design.estimatedLines le/gt sizeLimit)`                                                                                                                     | open `judgment:size` with `input: design.plan` on too-big                                       |
| `skip-design-review` / `design-reviewed` | `design-review → shaped`                                | `requireDesignReview` is false / architect `reading` child `ended-in ready`                                                                                                   | the step into `design-review` opens the architect `reading` when required                       |
| `design-one` / `design-split`            | `design-size-judging → design-review` / `splitting`     | `children(judgment:size, ended-in settled-one / settled-split)`                                                                                                               | none                                                                                            |
| `go`                                     | `shaped → building`                                     | lead `Go`, authorization `go`                                                                                                                                                 | open `proof` child for the verifier with the order's fields                                     |
| `result`                                 | `building → result-sizing`                              | builder `Result`; `children(proof, ended-in written)`; computed `compare($answer.head ne $field.lastReadHead)`                                                                | record `repo`, `head`, `changedLines`                                                           |
| `fits` / `too-big`                       | `result-sizing → reading` / `size-judging`              | computed `compare(changedLines le/gt sizeLimit)`                                                                                                                              | on fits, open three `reading` children (architect, verifier, reviewer) with `head: $field.head` |
| `review-as-one` / `split`                | `size-judging → reading` / `splitting`                  | `children(judgment:size, ended-in settled-one / settled-split)`                                                                                                               | as `fits` / none                                                                                |
| `split-part`, `split-done`               | `splitting → splitting` / `waiting-parts`               | lead `SplitPart` (bounded by `maxSplitParts`) / `SplitDone`                                                                                                                   | open child `outcome`                                                                            |
| `accept`                                 | `reading → merging`                                     | lead `Accept`; `children(reading, ended-in ready, where head = head)`                                                                                                         | none                                                                                            |
| `reopen`                                 | `reading → building`                                    | lead `Reopen`; `children(reading, ended, where head = head)`; bound `reopens`: `max: maxReopenRounds` (`byField: project`), `onLimit: lead`                                   | record `lastReadHead = $field.head`                                                             |
| `loop-escalation`                        | `reading → escalated`                                   | lead `LoopEscalation`; `bound-reached { step: reopen }`                                                                                                                       | open `conversation` for chief of staff, `escalationQuestion: $answer.question`                  |
| `merge`                                  | `merging → released`                                    | lead `Merge`; computed `compare($answer.head eq $field.head)`; check `ci.green { repo, head }`; `children(reading, ended-in ready, where head = head)`; authorization `merge` | none                                                                                            |
| `seen-by-check`                          | `released → seen`                                       | `seenBy = check`; check `production.seen { project, head }`                                                                                                                   | none                                                                                            |
| `judge-seen`, `seen-by-judgment`         | `released → seen-judging → seen`                        | `seenBy = judgment` / `children(judgment:seen, ended-in settled-yes)`                                                                                                         | open `judgment:seen` (`requiresEvidence`)                                                       |
| `end-at-released`                        | `released → closing`                                    | `seenBy = none`; lead `EndAtReleased`                                                                                                                                         | record the reason                                                                               |
| `to-close`                               | `seen → closing`                                        | none                                                                                                                                                                          | none                                                                                            |
| `close`                                  | `closing → closed`                                      | lead `Close`; check `health.no-regression { repo, head }`; children ended                                                                                                     | record `prune`                                                                                  |
| `close-despite-regression`               | `closing → closed`                                      | lead `CloseDespiteRegression`; authorization `accept-regression`; children ended                                                                                              | record the decision                                                                             |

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
modules/protocols/lib/guild.ts           byField projection of requireDesignReview, seenBy, allows*, maxReopenRounds
modules/scenarios/lib/outcome-template.ts  driveOutcome(scripted seats, stop at state), used by stories 3–5 and 12–23
```

## 4. Boundaries

| Boundary                  | Single source of truth                                    | Single decode path                                 | Conformance test                                                                                                             |
| ------------------------- | --------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Config → projected fields | `AdmittedGuildConfig`                                     | `guildInstallation` only. No protocol reads config | `guild-spec.test.ts`: changing a project's `productionReady` changes `casesHash`, and its `seenBy` value is the expected one |
| Answers                   | Effect Schemas above, lowered                             | telar's `check_answer`                             | Scenario negatives: `Reopen` with no finding refused at `/findings`                                                          |
| World checks              | `checks` declared in the spec, with their `input` schemas | `world-event` decoding in telar                    | A `ci.green` for another head does not satisfy `merge`                                                                       |

## 5. Invariants as Types

| Type or rule                                                      | Invariant shown in the sketch                                  | Failure it rules out                                           |
| ----------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| `Reading*` as `Ready` or `Reopen` with `NonEmptyArray<Finding>`   | A reopen always says why                                       | A reopen nobody can act on                                     |
| `head` written only by `result`                                   | Readings and merge see one head per round                      | A head that moves while readings run (lesson 7, protocol half) |
| `children(..., where head = head)` on `accept` and `merge`        | Only the current round's readings count                        | A merge on readings of an older head                           |
| `result` needs `head ne lastReadHead`                             | Each round reads a new head                                    | A reopened round whose old readings block `accept` forever     |
| `merge` needs `compare($answer.head eq $field.head)`              | The merged head is the read head                               | Merging a head other than the read one                         |
| `result` needs `proof ended-in written`                           | The proof exists before any result                             | A proof written from the code                                  |
| `Order.subtraction` and `Design.removes` required                 | Every order and design states what it removes                  | Pruning left out of the work                                   |
| `BreakReading.testFindings` key required, may be empty            | The reviewer answers about tests every time                    | Tests never questioned                                         |
| `seenBy` one of three literals                                    | Exactly one path out of `released`                             | An outcome stuck at released, or two ways out                  |
| `reopens` bound `max: maxReopenRounds` (`PositiveInt`, default 2) | The third reopen is refused and only `loop-escalation` remains | Endless review loops                                           |

Threat model: honest mistakes in guild and team code. A builder's push grant while readings run is T12's (the git power half of lesson 7).

## 6. Cross-Repo Contracts

| Contract                                                                   | Owner                                     | Here                           |
| -------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------ |
| `children.where`, `ended-in`, `byField` fields, `bound-reached` debts      | telar (T8a)                               | outcome, triage, merge         |
| Computed `telar.std/compare/1`                                             | telar (T7a)                               | sizing, merge                  |
| `ci.green`, `production.seen`, `health.no-regression` check names and args | guild (this ticket), declared in the spec | world sources later (T13, T14) |
| `size`, `seen`, `triage` questions                                         | guild (T7's `GUILD_QUESTIONS`)            | outcome, triage                |

## 7. Size Plan

About 4,000 changed lines in 5 PRs. Generated files: none committed (lesson 18).

| PR  | Scope                                                                                                                           | Est. lines | Proof on its own                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ---------: | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Pin to T8a; lowering of `where`, `ended-in`, `byField` fields; `reading`, `proof` protocols; classes; config projection         |       ~750 | Spec tests; story 14's blind views: a reader sees its case and the parent only                                                              |
| 2   | Outcome answers; `outcomeProtocol` from `ordered` to `reading` (design, both sizings, go, proof, result); `outcome-template.ts` |       ~950 | Stories 13, 16, 22: result refused before the proof is written; 1,200 lines opens the size judgment; an order without `subtraction` refused |
| 3   | `reading` to `closed`: accept, reopen bound, loop escalation, merge gate, seen paths, close and close-despite-regression        |       ~950 | Stories 12, 15, 17, 18, 19                                                                                                                  |
| 4   | Triage, `outcome-light`, `allows*`; `order-outcome` opens `triage`; stories 3–5 regenerated through the template                |       ~750 | Story 21; T5's stories 1–7 still green                                                                                                      |
| 5   | Split path; reviewer test findings; story 23; the remaining edge scenarios (CI for another head, regression without the class)  |       ~600 | Story 23 and the edges                                                                                                                      |

## 8. First Failing Tests

1. `guild/story-17-merge-other-head-refused`: readings ready on head `a`, CI green on `a`, lead `Merge { head: "b" }` refused (`UNSATISFIED_NEED`) (PR 3).
2. `guild/story-15-third-reopen-goes-to-conversation`: two reopens pass, the third is `BOUND_REACHED`, `LoopEscalation` opens a conversation (PR 3).
3. `guild/story-13-proof-before-result` (PR 2).
4. `guild/story-19-regression-blocks-close`: `health.no-regression` not ok, `Close` refused; `CloseDespiteRegression` by the lead without the class refused, with the class accepted (PR 3).
5. `guild/story-21-triage-picks-allowed-protocol`: all four rows of the triage table (PR 4).

## 9. Out of Scope

- Actions on the world: opening the PR, merging, deploying. The merge here is the authorized decision. The git power that performs it and refuses a non-fast-forward push is T12's.
- Cross-repo outcomes (T15). The health round after close (T14). Runnable reproductions on findings (lesson 6, not decided).
