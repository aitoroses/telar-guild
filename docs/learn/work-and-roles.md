# Work and roles

Work in guild runs as cases inside [areas, projects, and repos](why-guild.md#areas-projects-and-repos). Each case follows a declared protocol, and each step belongs to a named role.

## Conversations and topics

Unstructured chat mixes unrelated goals until nothing closes cleanly. A team needs a bounded place to talk through one goal and track the work it starts.

A **topic** is a **conversation** case opened inside an [area](why-guild.md#areas-projects-and-repos). Each conversation has a `kind` (`subject`, `person`, or `ritual`) and a `doneWhen`. A **ritual** is a recurring conversation on a cadence, such as a weekly review, where each case follows the previous one. A conversation stays open until all of its child cases close, including any `delegation` child opened when [federation](configuration-and-seating.md#federation) is enabled to track a case in another registered instance.

This structure isolates one goal per conversation and connects every change back to the discussion that started it.

An open area and a talking conversation owe nothing, so they never wake the chief of staff by themselves. A new area tells the chief of staff with an `area-opened` message, and a User's reply on a conversation reaches it as a `conversation-answered` message. An escalation is the exception: its chief-of-staff answers stay owed, because the lead's outcome waits on them ([ADR 0095](../adr/0095-standing-conversation-and-area-steps-owe-nothing.md)).

## Outcomes and orders

Talking about a change does not guarantee it gets designed, reviewed, and verified before landing. Delivery needs its own lifecycle separate from the conversation that asked for it.

[Keep one builder across focused pull requests](../adr/0133-keep-one-owner-across-reviewable-changes.md). Split a root at design acceptance only when the parts have independent acceptance criteria and benefit from separate delivery. Line counts inform review.

An **outcome** is one unit of software delivery for a [project](why-guild.md#areas-projects-and-repos). An **order** opens an outcome with a `title`, a `doneWhen`, and a `subtraction` stating what the change removes or simplifies. Every outcome moves through design, build, review, merge, and close, or splits into independently deliverable parts at design acceptance. Each `Design` anchors `estimatedLines` with a `sizeReference` citing a merged PR of the same kind and its real production lines. Both `Built` and `AlreadyMet` admit `repo` only as one of the installation's configured `repos[].id` values from [Repositories](../reference/config.md#repositories), rejecting `owner/name` or unknown values at admission before any gate runs ([ADR 0114](../adr/0114-outcome-results-admit-repo-only-as-an-installation-repo-id.md)). After `Built`, review opens immediately. The advisory `result.diff` check records the actual diff on GitHub in parallel. When [team configuration](../reference/config.md#top-level-settings) sets `slots.build`, only that many outcomes run concurrently in `proving`, `building`, or `consulting`; excess outcomes wait in `going` in FIFO order, and reopened outcomes wait in `reopening` and enter the next free slot ahead of new outcomes in `going` ([ADR 0109](../adr/0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md)). Because telar's build slot enforces that limit automatically, the lead answers `Go` once an outcome is shaped rather than counting slots or holding `Go` back with `telar wait`; `telar wait` is kept for real dependencies on other cases or observed checks. From any non-final pre-merge state (`ordered`, `designing`, `shaped`, `going`, `reopening`, `proving`, `building`, `consulting`, `submitted`, `reading`, `accepted`, `merging`, or `ci-failed`), the chief of staff can cancel an outcome with `telar withdraw <case> --reason "..."`: telar cancels the outcome and its open children atomically, frees any held `build` slot, unblocks cases waiting on it, keeps any independent outcome ordered inside an escalation open under the enclosing conversation, and runs `guild/action/github-close-outcome-prs/1` to close the outcome's open unmerged GitHub pull requests without touching merged PRs, `AlreadyMet` commits, or unrelated PRs; post-merge states, shared recovery states (`escalated`, `reopen-granted`, `ci-retry-granted`), and split parents with open parts (`parts-open`, `waiting-parts`) refuse `telar withdraw` with `WITHDRAW_NOT_ALLOWED_IN_STATE` and keep `EndEscalation` or `AbandonParts` ([ADR 0111](../adr/0111-withdraw-ends-an-outcome-from-every-pre-merge-state-and-closes-its-prs.md), amending [ADR 0107](../adr/0107-the-chief-of-staff-can-withdraw-an-outcome-before-building.md)). An outcome whose order is already met on the default branch skips merge.

A split parent reaches `closed` through the lead's `Close` once every part has closed. A withdrawn part blocks that close, and `AbandonParts` ends the parent for work that was not delivered. When a withdrawn part's work was re-ordered and closed as another outcome, the lead answers `ReplacePart` on the parent with `replacement: { part, by }`, the withdrawn `part` and the outcome `by` that delivered it, and a decision. The decision is recorded with that `replacement`, so it always names both cases. The part then counts toward `Close` once `by` has closed. A replacement never chains: `by` names the outcome that closed, not another withdrawn one. The pinned telar checks the link, and guild only records it ([ADR 0131](../adr/0131-a-withdrawn-part-counts-only-through-a-recorded-closed-replacement.md); refs [telar#544](https://github.com/aitoroses/telar/issues/544)).

Separating outcomes from conversations lets one conversation start several independent changes while waiting for all of them to finish.

## Roles

When one agent both designs, builds, and reviews its own change, blind spots pass unchecked. Visibility also leaks when a reviewer reads the builder's notes before judging the code.

Each role has a seat binding and a trail view.

| Role             | Job                                                                                                                               | Binding         | View      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------- | --------- |
| `user`           | The **User** guild works for; holds zero debts and owns [reserved classes](needs-and-messages.md#needs-and-authorization-classes) | `all`           | `all`     |
| `chief-of-staff` | The **chief of staff** facing the User in conversations                                                                           | `all`           | `all`     |
| `area`           | The **area seat** holding one area's context and opening topics                                                                   | `ancestor:area` | `lineage` |
| `area-architect` | The **area architect** answering for quality across one area                                                                      | `ancestor:area` | `lineage` |
| `topic`          | Holds one conversation with the User                                                                                              | `case`          | `lineage` |
| `lead`           | The **lead** running a project's outcomes from order to close                                                                     | `field:project` | `lineage` |
| `architect`      | The **architect** maintaining a project's technical direction across deliveries                                                   | `field:project` | `lineage` |
| `builder`        | The **builder** building an outcome's change from the design                                                                      | `case`          | `lineage` |
| `verifier`       | The **verifier** writing and running an outcome's proof blindly                                                                   | `case`          | `blind`   |
| `reviewer`       | The **reviewer** trying to break the result and auditing tests                                                                    | `case`          | `blind`   |
| `retro`          | Reconstructs decisions in real work and identifies what would help agents choose well                                             | `case`          | `all`     |
| `gardener`       | Finds choices a repository can eliminate and tests simpler defaults in isolation                                                  | `case`          | `all`     |

A `blind` view restricts a seat to its own case and parent metadata. A `lineage` view exposes the case's ancestor chain. An `all` view sees every case in the installation. Each role also declares a concise `brief` (case fields and a recent `decisions` section) so `telar show` prints compact text (`telar.show/2`) under 8 KB per debt, while `telar case <id>` renders each protocol's declared `display` title, ordered fields, and `decisions` section.

Clear role boundaries unlock independent verification before any change merges.

## Decisions

A decision written in prose, or copied onto a case when it opens, never reaches the work that starts before it or the parts that open after it. Each seat then works from its own copy, and none of them is complete.

A **decision** is a typed field of the answer that makes it: `decision`, `why`, `evidence` (typed refs), and `supersedes` when it replaces an earlier one. These answers carry a `decisions` array, which is `[]` when the answer decides nothing:

| Role                | Answers                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `architect`         | `Design` on the outcome design                                                                                           |
| `lead`              | `Go`, `ReopenDesign`, `Accept`, `Reopen`, `Merge`, `RetryRelease`, `SplitPart`, `EndAtReleased`, `Decide`, `ReplacePart` |
| `builder`           | `Built` (where each deviation from the design goes)                                                                      |
| `chief-of-staff`    | `Order`, and `Decide*` and `ResolveDecision`, which must carry at least one decision                                     |
| `architect`, `lead` | a consult's `Answer`, `Forward`, and `Close`                                                                             |

Readers carry none: their verdicts are findings, and their view is blind.

Each such answer appends one record to the `decisions` field of the case it answers, and nowhere else. A decision's id is `<answer fact id>#<index>`, which the trail fixes and no seat stores. Each role's `brief` includes a recent `decisions` section in `telar show`, and `telar case <id>` prints a case's `decisions` section alongside its fields. A decision recorded on a conversation after its `Order` reaches the open outcome at once. Split parts are siblings and do not see each other. When a part's `Built.decisions` binds later parts, the lead records it on the parent with `Decide`, and every part reads it there.

`telar query decisions <case>` lists decisions on one case, newest first, bounded to 50 rows by default; pass `--limit 0` for all rows, `--fields why` for rationale previews, and `--json` for untruncated values. A record written before decisions were typed reads its `rationale` as `why` ([ADR 0084](../adr/0084-decisions-are-typed-answer-fields-recorded-on-their-own-case.md)).

### How the architect recovers a project decision

A change to a writer can break a reader from an earlier delivery. The project
architect checks the order's spec and dependencies first. When a boundary
changes, look for a precedent by project and contract term.

```sh
telar query project-designs alpha --match identity --json
```

The view returns the three most recently closed matching builds visible to
the seat. It searches titles, design summaries, repository names and spec
references. Each row includes the final design summary, invariants and
submitted head. A withdrawn attempt or an already satisfied order contributes
no build. A missing match leaves the history unknown.

Read the relevant case's [decisions](#decisions). Check the current code and
repository decisions before reusing a precedent. For example, an old reader
may have been retired. If it still runs, name the reader in the design, order
the changes so it keeps working and give the builder a test that would catch a
break. Cite the evidence in the design decision. The architect can settle
technical [consults](#consults) inside that contract. The lead still checks
acceptance and budget.

### Before the lead gives Go

The compact brief previews up to three decisions. A design may have more, and the
preview omits the reasons. For example, a plan to compare two commands may
look sufficient until the approval requires both runs to start with an empty
cache. Check the full order and the architect's reasons before committing the
builder's time.

If you need to recover the design, run `telar case <id> --data`. To read just
the order, design and decisions with `jq`, use the outcome ID in place of
`c-000042`.

```sh
telar case c-000042 --data --json | jq -e '
select(.protocol == "outcome" and .phase == "open" and .state == "shaped") | {
  case, phase, state,
  order: (.data | {
    title, project, doneWhen, approvalTerms, subtraction, specRef,
    summary, removes, plan, estimatedLines, sizeReference, changeKind,
    invariants, outOfScope, priorFindings, decisions
  })
}'
```

The filter returns no order if the outcome is no longer open and shaped.
Check the ID before acting. If an older Retro or Garden order lacks
`approvalTerms`, [check the original approval](../how-to/run-retro-and-garden.md#decide-and-measure).
Refresh the delivery budget separately before giving `Go`.

## Consults

A question a seat asks through its provider dialog waits for a person to click, and its case waits with it. So no seat asks that way: every question goes through the seat's own answer.

Each seat first answers its own doubts by the **default answer rule**: the default answer is the one that keeps the system's quality and health, the best design, within the outcome's `doneWhen` and `outOfScope`, with the decisions already on the trail applied. The builder records that choice as a decision in `Built.decisions`. Only a doubt the rule does not settle is asked: every option changes `doneWhen` or scope, or the options differ in scope with no difference in quality.

A `builder`, `verifier` or `reviewer` asks by answering `Ask` on its case with `telar answer`. The case moves to `consulting` and opens a **consult** that a named role owes:

| Asker      | Asked while            | Owed by                                         |
| ---------- | ---------------------- | ----------------------------------------------- |
| `builder`  | `building`             | `architect`, who may `Forward` it to the `lead` |
| `verifier` | `proving`, its reading | `lead`                                          |
| `reviewer` | its reading            | `lead`                                          |

The owner answers `Answer` with an answer for each question it answers, and its decisions. The case returns once the consult its latest `Ask` opened ends. An asker that settles its question first answers `Withdraw`, which returns its case at once. The consult stays owed, and its owner answers `Close` with the reason ([ADR 0090](../adr/0090-a-case-bound-seats-dialog-becomes-a-consult.md)).

When a verifier or reviewer resumes after asking the lead, run `telar show --full --json` from the seat that asked. In `childReply`, match each `questionId` to the question you asked. The seat sees only the answers to its latest answered request while it owes the next step. A withdrawn request has no reply. If an answer is missing, report the gap before relying on it. The consult and the other readers’ work stay private.

The other roles ask elsewhere. The `lead` answers `LeadEscalation`. The `architect` asks no one: it decides by the default answer rule and forwards a builder's consult to the lead. The chief of staff, an area and a topic ask the User with the conversation's `Ask`, such as `AskNonReserved`.

The runner answers any question a provider dialog still raises, once, on its free-text field, with a fixed text that points the seat at its own `Ask`. It never answers any other dialog: it shows it as `pendingInteraction` in `telar status` ([ADR 0096](../adr/0096-every-question-is-an-ask-and-the-runner-redirects-every-dialog.md)).

## Waiting on another case

Any seat that holds an owed debt and needs another case to finish first parks the case on the trail with `telar wait <case> --on <case>... --reason "..."` and ends its turn. telar records the wait on the trail, checks for wait cycles at write time, stops waking the seat or marking the case stuck while the wait is active, and clears the wait automatically on the pass that ends the last awaited case so the owning seat wakes again ([ADR 0109](../adr/0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md)).

A private background poll or verbal hold is not a wait. Nothing on the trail says the seat waits, so the case looks stuck and nothing wakes it when the other case lands.

No guild protocol declares per-shape `Await` variants or awaiting states; telar validates at write time that every target case is open and creates no cycle (`WAIT_CYCLE`), and clears the wait automatically when every target settles or when an answer moves the case.

The chief of staff queues work behind other cases on a root conversation by answering `Hold` with the note in `understood` and the case ids in `after`. The note is appended to the conversation's notes, and a `hold` case opens that waits for every named case to end. On the pass that ends the last of them, the hold is due and the chief of staff owes it a `hold-answer`: `telar show` lists the debt with the note, and it wakes the chief's seat. The debt stays until the chief answers `Order` or `OrderPart`, which opens the outcome under the root conversation, `Hold` with new case ids, which waits again, or `Drop`. If a named case can never end, such as the conversation itself, the chief answers `Drop` on the hold while it waits. A plain `Note` waits for nothing and opens nothing ([ADR 0102](../adr/0102-a-held-note-waits-on-the-trail-for-the-cases-it-names.md), [ADR 0121](../adr/0121-a-due-hold-is-a-debt-on-the-chief-of-staff.md)).

## Proofs and readings

Tests written only by the builder confirm what the builder remembered to check. Reviews that rely on the builder's walkthrough miss defects the diff itself exposes.

When the lead gives go on an outcome, guild proves and reads the result blindly:

- A **proof** is the evidence that an outcome satisfies its order. When both `readers: "full"` and `changeKind: "new-shape"` hold, go moves the outcome to `proving`. The `verifier` writes the proof on the outcome from `doneWhen`, any `approvalTerms`, `invariants` and `outOfScope` before the build. The proof includes scenarios that fail today and `proofChecks`, each with a title, setup, command and expected output. Only then does the outcome move to `building`, and the builder runs every proof check at its head before opening the pull request ([ADR 0081](../adr/0081-the-verifier-proves-on-the-outcome-before-the-build.md)). While building, when the proof misreads the order, the lead answers `Reprove` with findings that name each disputed check or scenario and quote the order, and the outcome returns to `proving` for the verifier to rewrite, or to keep a check or scenario and say why in its `reply`, which the next readings show; a second dispute escalates. Only an outcome that went through `proving` can be reproved ([ADR 0089](../adr/0089-the-lead-sends-a-proof-that-misreads-the-order-back-to-the-verifier.md)). While building, when the work cannot finish because its workspace or premise is gone, the lead answers `Stop` with a question, and the outcome escalates to the chief of staff. The lead alone cannot end the outcome: the chief of staff closes it with `EndEscalation`, resumes the build once with `GrantExtraReopen`, or returns it to `designing` once with `GrantExtraDesignReopen`. A stopped outcome records no result and opens no reading ([ADR 0092](../adr/0092-the-lead-stops-an-outcome-that-cannot-finish-building.md)). With `readers: "full"` on a `same-shape` or `move` design, go moves straight to `building` and no proof is written.
- A **reading** is a blind evaluation of the built commit head. By default (`readers: "reviewer"`), or whenever a design is `same-shape` or `move`, guild opens one reading for the `reviewer`, who tries to break the change, audits unjustified tests, and answers `Ready` or `Reopen`. On a proven outcome, guild opens blind readings for `architect`, `verifier`, and `reviewer`, and the verifier runs every proof check at the head. Each reading carries the design's `invariants` and `outOfScope` and the outcome's `proofChecks`. Each reading's title renders as `<reader> reading of <case> · <title>`, without the 40-character commit SHA. The reviewed commit SHA stays visible in the `head` field of `telar case` and in reader briefs. A reading already open before the upgrade upcasts with the project name in place of the outcome title.
- A project with `readers: "full"` can need both extra readings even when the design says `same-shape`. For example, a small follow-up can include an unmerged change to a public contract. After the reviewer answers `Ready` in a full round, the chief of staff can answer `CompleteReview` once with the reason. The architect and verifier read the same commit in the same round. The existing verdict stands. The lead waits for both new verdicts before accepting.

<details>
<summary>Findings</summary>

When a reader answers `Reopen`, each finding records a title, detail, and supporting evidence. When the lead reopens the outcome, those findings become its `priorFindings`, and the next round's readings carry them. The reviewer answers `priorResolutions` with one entry per prior finding, `fixed` or `still-open`. A verdict that misses a prior finding, or a `Ready` that leaves one `still-open`, returns the reading to the reviewer. The reviewer reopens only on still-open findings or defects the fix introduced, so later rounds converge instead of reviewing the change from scratch ([ADR 0082](../adr/0082-later-readings-converge-on-prior-findings.md)). Storing runnable reproductions with findings is an undecided proposal and is not implemented; see **Reproduction** in [GLOSSARY.md](../../GLOSSARY.md#work).

By default the lead may reopen after readings twice. A third `Reopen` is refused, and the lead answers `LoopEscalation` so the chief of staff decides. `defaults.maxReopenRounds` in [Team configuration](../reference/config.md#defaults-and-scoped-settings) sets this bound, and a team or project may set it to 1 ([ADR 0091](../adr/0091-reading-and-merge-reopens-have-their-own-bounds.md)).

</details>

Blind proofs and readings give the lead concrete evidence before merging.

## Released, seen, and production checks

Merging a pull request does not prove the change reached users or works in production. Treating merge as finished hides broken deployments.

The lead answers `Merge` only after the merge command succeeded. Finish stacking and refresh the base before submitting the reviewed head; if the pull request head changes before merge, reopen for fresh readings rather than merging an unreviewed commit. Merge with `--match-head-commit <head>` and verify the resulting pull request before recording `Merge`. When a recorded `Merge` never lands and GitHub reports the pull request not merged, the lead answers `Reopen` from **merge-requested** with the refusal as a finding, so the builder rebases. That reopen shares the merge reopen bound, and past it the lead answers `LoopEscalation` ([ADR 0094](../adr/0094-a-refused-merge-leaves-merge-requested-through-a-reopen.md)).

When an existing upgraded `Built` outcome is stranded in **merge-requested** because a no-content stacked base refresh advanced the bound pull request's head before squash-merging the exact reviewed tree onto the default branch, the lead recovers the same outcome without changing its reviewed `head` or editing the trail ([ADR 0135](../adr/0135-reconcile-a-verified-no-content-stacked-pr-merge.md)): upgrade and check the installation (`telar update`, `telar check` with zero `PINNED` lines), settle any open escalation on the outcome first through the chief of staff's `CloseRequest` without ending the outcome, inspect `telar case <id> --data` to verify the fact-derived original PR binding (`originalPrNumber`, `originalPrUrl`, `originalPrHead`, `originalPrFact`, `originalPrRound`), and dry-run then submit optional `ReconcileStack` (`finalHead`, `squash`, and a recorded `decisions` entry) on that case. Guild enters **stack-verifying**, proves the exact bound PR, ordered parents `F = [H, P]` and `S = [P]`, identical trees across `H`, `F`, and `S`, and default-branch ancestry through `github.merged`, and requires green `ci.green` at both `H` and `F`. Any invalid or mismatched graph evidence returns the outcome to **merge-requested** with a recorded refusal and clears the candidates; optional `CancelReconcileStack` cancels a pending request back to **merge-requested**. If the `stack-reconciles` bound (10 attempts) is exhausted, the lead answers `LoopEscalation` from **merge-requested** so the chief of staff can close the child escalation and resume verified reconciliation once with `GrantExtraStackReconcile` (`finalHead`, `squash`, `decisions`) directly into **stack-verifying** without bypassing any check, or close with `EndEscalation`. Red required head CI moves the outcome to **stack-ci-failed**, where the lead answers `RetryCi` (sharing the `ci-retries` bound), `CancelReconcileStack`, `Stop`, or `LoopEscalation` (resolved by one-shot `GrantExtraCiRetry` back to `stack-verifying`, never a second merge). Passing `stack-verifying` enters **main-checking** pinned to the verified squash `S`, disables every zero-production shortcut, and requires **release-waiting** to observe a published non-draft, non-prerelease latest release whose merge base is `S` with affirmatively uploaded build artifacts from the configured repository and release tag before closing.

An `Accept` moves the outcome to **accepted**, which it leaves at once by the kind of result. A `Built` result moves to **merging**. An `AlreadyMet` result has nothing to merge, because its head is already on the default branch, so it moves straight to **released** with no `Merge`, no `github.merged` and no CI on a merge commit ([ADR 0097](../adr/0097-an-already-met-result-skips-the-merge-path.md)).

After the lead merges, an outcome on a repo with CI waits in **main-checking** for CI on its merge commit into the repo's default branch, even when the same head also merged into another branch. Green CI ends `main-checking` with no answer from anyone, and a repo without CI meets the CI requirement at once. The outcome then moves to **release-waiting** when its result has production lines, or straight to **released** when it ships no code, on every repo, GitHub or not (below). Red CI moves it to **main-failed**, where it cannot close, and the lead answers one of three ways ([ADR 0086](../adr/0086-an-outcome-waits-for-green-ci-on-its-merge-commit.md)):

- `RetryCi` after rerunning the failed runs on the merge commit, when the failure was a flake.
- `Reopen` with findings, so the builder opens a fix-forward pull request branched from the current default branch.
- `LoopEscalation` once the retry or reopen bound is reached. The CI retry bound is shared with `ci-failed`, and the merge reopen bound with `merging`, `ci-failed` and `merge-requested`. Reopens after a reading count against a bound of their own ([ADR 0091](../adr/0091-reading-and-merge-reopens-have-their-own-bounds.md)).

In **release-waiting**, an outcome on a GitHub repo waits for the observed check `release.published`, which reads the repository's latest published (non-draft, non-prerelease) GitHub release (`GET /releases/latest`) with `github:token` and verifies that its tag contains the pull request's merge commit ([ADR 0111](../adr/0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md), amended by [ADR 0113](../adr/0113-github-observers-use-host-token-and-surface-gate-errors.md)). Until the repository's latest published release contains that merge commit, the outcome stays in `release-waiting` with the observer's waiting reason shown (naming the merge commit and either the missing latest release or the latest release tag and compare status) and owes the lead nothing (optional `LeadEscalation` and `Stop` remain available). If GitHub refuses `release.published` with an auth or rate-limit error, the observer records `ok: false` with an `observer-error` link and the outcome moves to **release-blocked**, where the lead answers `RetryRelease` (bound 3) after restoring access, `LoopEscalation` once the bound is reached, `Stop`, or `LeadEscalation`. Once `release.published` passes, the outcome moves to **released** with no agent turn. An outcome that ships no code waits for no release: its recorded `prodChangedLines` is 0, and on a GitHub repo the observed check `result.prod-size` confirms 0 production lines on the pull request. Docs, Markdown, tests and generated files count 0. Such an outcome moves from `main-checking` straight to **released**. A non-GitHub repo has no pull request to observe, so its recorded 0 is enough. A zero claim that GitHub's diff contradicts still waits in `release-waiting` ([ADR 0127](../adr/0127-an-outcome-that-ships-no-code-closes-without-a-release.md)). An outcome with production lines on a non-GitHub repo, or on a GitHub repo that opts out with `releases: false` in [Repositories](../reference/config.md#repositories), passes straight through `release-waiting` to `released`. An `AlreadyMet` result skips merge, `main-checking`, and `release-waiting` entirely.

Once released, moving from released to **seen** depends on whether the project is **production-ready** (at least one of its repos has a live **production check**, and every other repo explains why it has none):

- On a production-ready project, guild observes the change in production through a repo's production check (an HTTP endpoint, a log query, or an agent check with evidence) before closing.
- On a project that is not production-ready (`productionReady: false`), the lead explicitly ends the outcome at released (`EndAtReleased`) before closing when the repo declares a `measureCommand`, so closing still checks that no measure regressed.
- On a project that is not production-ready whose repo declares no `measureCommand`, guild closes the outcome automatically once all its child cases have ended. The lead answers neither `EndAtReleased` nor `Close` ([ADR 0079](../adr/0079-an-outcome-on-a-repo-with-no-measure-closes-by-itself-at-released.md)).

Work and roles define who acts at each phase of a case. Next, [Needs and messages](needs-and-messages.md) explains what lets each step move and how seats communicate.

## Ask for project status

Ask the chief “How is the project going?” even when the inbox is empty. The
chief should report what shipped, group dependent waits under their cause,
name the role that can act next and identify decisions that need you.
Acknowledge uncertainty before starting a repair.

```sh
telar status
telar query objectives
```

The first command reports host health, capacity and current work. The
[objectives view](../../modules/queries/lib/objectives.ts) follows visible
delivery orders across attempts. Compare the original acceptance with the
latest fact and read the linked case before deciding. A replacement counts
only with a recorded link in the same project. An objective can have several
open leaves. The declared role beside each leaf describes responsibility.
Check the seat before assuming anyone is running. An explicit wait names the
target case or observed check until the wait clears. Follow it with
`telar case <id>`. Waiting for a different order does not transfer its costs.

The chief wakes on an unread reply even without another assignment. Reading
the reply clears that signal. A manual seat or a live attach still takes
precedence. Set `wakeOnReply: false` on the chief to opt out.

The first automated turn gets the current role guide. Later turns carry its
opening summary and point to `telar show --full`. On terminal resume, a direct
Claude command receives the guide in one `--append-system-prompt` argument.
An existing system instruction option, an option terminator, a wrapper or
another executable leaves the resume command unchanged. An already open
terminal keeps the context it started with.

For example, one stopped part followed by a linked build and three dependent
parts can still represent one order. Count the delivery once. Report the build
and explain what the other parts need. The attempt count includes the original
order and its parts. Interrupted readings have no verdict. Costs cover only
priced turns. Check the unknown count, review allowance and elapsed time before
spending more. The objectives and delivery-budget views show the tighter
of the project and lead limits, or the only limit recorded. If neither
exists, the limit stays unknown. A lead budget alone leaves the mode
`unconfigured` and cannot activate automatic holds.

When the lead abandons work, the chief receives a notice on that transition.
A stopped order stays in the history even after an explicit cancellation.
When the parent improvement records `undelivered`, the stopped order shows
`final stop (undelivered)` whether it was withdrawn, abandoned or ended by
escalation. Its `stopCase` column names that improvement. The default columns
do not change, and `stopCase` is null outside a final stop. The `evidence`
column can name later activity, such as a closed seat, so it does not identify
the stop. Show both, then open the improvement's history:

```sh
telar query objectives --fields root,next,evidence,stopCase
telar query --json --fields root,next,evidence,stopCase objectives
telar case <stopCase> --story
```

The id does not explain the decision, so read the story before acting. A row
marked `reconcile disposition` needs a check of the
decision record before you count it as pending work.
Compare the last decision and any hold before acting. Record the owner, a
cancellation or a deferral with a review condition. Never infer permission
to resume from an old row, matching title or an empty inbox. Work that was
never ordered needs its conversation or decision record.

## Evaluate a role decision

The [role definitions](../../modules/protocols/lib/roles.ts) give each role
its purpose, evidence to inspect, decision principle and responsibility.
Protocol steps, grants and visibility determine what it can do. A role
description cannot grant more authority.

Suppose the lead sees 20 rows in a report and the builder sees none.
The order requires the builder to show a count on a populated report.
Before `Go`, the lead checks whether the builder can use an approved fixture
that shows one row through the requested interface. The builder can then
reuse it before and after the change. If the order requires live data that
the builder cannot see, the lead raises the gap before work starts.

An empty report can prove the empty state. A verifier who must check a
populated row also needs access to one. If the order only concerns stored
values, a storage check can suffice.

When a builder claims a test protects the contents of a report, the builder
points to the assertion that would fail if a value changed. A row count can
stay the same when a value changes. If the order only asks for a one-time
comparison, report the observed difference or match on the requested
revisions. That comparison makes no promise about future test coverage.

For a required negative control, keep the assertion intact. Suppose a report
should say `west`. Changing the expectation to `east` makes the test fail even
if the reader always returns `west`. Instead, have the producer emit `east`
for the same request. Check that the destination assertion fails, then
restore the producer and confirm the test passes. A reader that ignores the
record would pass both runs.

The [examples](../../tests/lib/role-decisions.ts) cover action, restraint and
changed evidence for each operating role. The default tests exercise the
scorer with known decisions and invalid alternatives. They make no model
calls. The installation scenarios separately exercise the protocol and replay.

To probe decisions with a model, use a local checkout with the Claude CLI
configured and an explicit spending limit. Choose the same model on each
revision. For example, with `EVAL_MODEL` already set in the shell, run

```sh
EVAL_MODEL="$EVAL_MODEL" EVAL_USD=2.75 node tests/lib/role-experiment.ts chief-of-staff lead architect
```

Each call starts in an empty directory with tools disabled and the compiled
guide. The participant sees the facts and action vocabulary. The scoring key
stays with the evaluator. In these exercises, `proceed` takes the requested
step now. `investigate` means a check or an in-scope fix comes first.
The runner reserves 0.25 USD before each call and
deducts reported usage. The limit applies per invocation. Reconcile interrupted
calls before resuming. Keep the output private.

Pair rows by scenario digest and model. Compare actions, citations, explanation,
elapsed time, tokens and reported cost. Inspect the reason yourself. The
scorer checks presence and identifiers only. Treat absent results as
inconclusive. A synthetic choice cannot prove behavior in a long-lived seat.
Use [Retro and Garden](../how-to/run-retro-and-garden.md) to compare real
incidents, test one bounded change and propose adoption with evidence.
