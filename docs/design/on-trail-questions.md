# Design: On-trail questions for every guild seat

Status: Design for architect review before build (ADR 0047).
Scope: Guild protocols (`outcome`, `reading`, `proof`, `conversation`), messages, scenarios, and `skills/guild/SKILL.md`. No changes to pinned `telar` (`0b37a39`).

## Problem

Today only the `lead` has an on-trail question (`LeadEscalation` on `outcome`, which opens a child `conversation` for `chief-of-staff`). Neither `builder` (on `outcome`) nor blind readers (`architect`, `verifier`, `reviewer` on `reading`; `verifier` on `proof`) have any on-trail way to ask a question.

At the same time, `skills/guild/SKILL.md` contradicts itself:

- `## Escalating` states "No other way to reach another seat exists."
- `## Never allowed` permits `bb thread tell` to the chief of staff ("to any thread other than the chief of staff named in your brief") and tells seats to "Ask the chief of staff instead" for reserved classes (`money`, `credentials`, `people`, `irreversible`).

That off-trail path caused a seat to send a `bb thread tell` and wait for a reply outside the trail while the trail never changed and the host never woke it again.

## Goal and constraints

1. Every guild seat asks its questions on the trail and never off it. Delete the `bb thread tell` allowance and "Ask the chief of staff instead" phrasing from `skills/guild/SKILL.md` (and remove the chief-of-staff thread id from seat briefs in `scripts/pilot/seat.ts`, per ADR 0067).
2. Reuse existing protocol pieces (`conversation`) before introducing any new protocol.
3. Preserve blind reading isolation (ADR 0009, ADR 0027, telar ADR 0033): a reader on `reading` or `proof` sees only its own case and parent `outcome`, never sibling readings or ancestor conversations.
4. Work on the pinned `telar` engine (`0b37a39`) without re-implementing any engine rule in TypeScript (ADR 0041).
5. Work with hosts that wake a seat only when its own debts or unread messages change.

## Why no new `question` child protocol in pinned `telar`

The target shape is: the installation declares what each role may ask about and routes the question to whoever decides it; the answerer owes the answer, and paying it delivers back to the asking seat. Helpers ask the lead, not the User; the lead escalates to the chief of staff through `conversation`, and questions reach the User only through a `conversation` Brief (ADR 0008, ADR 0029).

Opening a child case (`conversation` or a new `question` protocol) from a `reading` or `proof` case **cannot deliver the answer back to a blind reader** on pinned `telar` (`0b37a39`):

1. `compute_seat_view` (`telar-core/src/seat/lib/mod.rs`) implements `ViewKind::Blind` as `{ own, parent }`. Children of `own` are never visible to a blind seat.
2. `seat_eligible_for_case` admits a `case`-bound seat only on its own case, so `emit-message` on a child case is never delivered to the parent's `case`-bound reader seat.
3. `ArgValue` (`telar-core/src/case/lib/effects.rs`) supports only `$field` (of the current case), `$answer`, `$literal`, `$seat`, and `$cause`. When a child closes, the parent cannot copy a field from the child's data into its own data or emit it in a message.
4. Switching `reading` or `proof` from `blind` to `lineage` would disable `case_bound_roles` enforcement (telar ADR 0033) and expose ancestor conversations to readers, breaking Story 14 and ADR 0027.

Using a child protocol for `builder` (which has `lineage` view) and an in-case step for blind readers would create two mechanisms for one act (violating ADR 0067).

Therefore, this design adds **zero new protocols**:

- **Builder / reader → lead**: an in-case question state on the working case (`outcome`, `reading`, `proof`). Paying `AnswerQuestion` records the Q&A on the case, emits `question-answered` on that same case to the asking role, and restores the asking seat's debt.
- **Lead → chief of staff (→ User)**: reuses the existing `conversation` child protocol via `LeadEscalation`.

If a future `telar` release adds child-to-blind-parent delivery (for example, parent `record-data` from a closed child or a child-readable view), the same `Ask` / `AnswerQuestion` shapes can migrate cleanly to a child case without changing seat behavior.

## Who may ask whom about what

Every seat asks through an `Ask` variant with a closed `QuestionSubject` enum (`"order" | "environment" | "reserved"`) and `question: EngineeringText` (agent audience, max 2000 scalars, allowing code and file refs):

- `order`: ambiguous or conflicting order clause, done-when, subtraction, or governing decision.
- `environment`: repo, branch, head, checkout, proof harness, CI, or tooling blocker.
- `reserved`: work needs an act in `money`, `credentials`, `people`, or `irreversible`.

| Asking role      | Protocol & state                                                                                                                           | Subjects                                                                               | Who owes the answer                        | Escalation path                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `builder`        | `outcome`: `designing`, `building`                                                                                                         | `order`, `environment`, `reserved`                                                     | `lead` on the same `outcome`               | `lead` answers `LeadEscalation` → child `conversation` (`chief-of-staff` → `user` via Brief) |
| `architect`      | `reading`: `reading-architect`                                                                                                             | `order`, `environment`, `reserved`                                                     | `lead` on the same `reading`               | `lead` answers `LeadEscalation` → child `conversation` (`chief-of-staff` → `user` via Brief) |
| `verifier`       | `reading`: `reading-verifier`; `proof`: `writing`                                                                                          | `order`, `environment`, `reserved`                                                     | `lead` on the same `reading` or `proof`    | `lead` answers `LeadEscalation` → child `conversation` (`chief-of-staff` → `user` via Brief) |
| `reviewer`       | `reading`: `reading-reviewer`                                                                                                              | `order`, `environment`, `reserved`                                                     | `lead` on the same `reading`               | `lead` answers `LeadEscalation` → child `conversation` (`chief-of-staff` → `user` via Brief) |
| `lead`           | `outcome`: existing lead states plus `designing-question`, `building-question`; `reading`: `question-<role>`; `proof`: `question-verifier` | Any escalation (`LeadEscalation`)                                                      | `chief-of-staff` on child `conversation`   | `chief-of-staff` decides non-reserved when User is away or asks `user` via Brief + clarity   |
| `chief-of-staff` | `conversation`: `talking` (existing)                                                                                                       | `AskNonReserved`, `AskSpend`, `AskCredential`, `AskExternalMessage`, `AskIrreversible` | `user` in `waiting-on-you` after `clarity` | Terminal (User decides)                                                                      |

Out of scope: `maintainer` (`round` protocol is not yet installed in `guild.ts`) and `missed-ack` (already answered directly by `chief-of-staff`).

## Schemas and message kind

### Asking variants

Because `telar` admits one answer shape per `(state, role)`, each asking state's answer schema becomes (or extends) a tagged union with an `Ask` variant:

- `QuestionSubjectSchema`: `Schema.Literals(["order", "environment", "reserved"])`
- `QuestionAskFields`: `{ subject: QuestionSubjectSchema, question: engineeringText(2000, ...) }`
- `outcome-design`: union of `Design` (existing fields: `summary`, `removes`, `plan`, `estimatedLines`, `changesShape`) and `Ask`.
- `outcome-build-result`: union of `Result` (existing fields: `repo`, `head`, `changedLines`, `removedLines`) and `Ask`.
- `proof-written`: union of `ProofWritten` (existing field: `scenarios`) and `Ask`.
- `shape-reading`, `proof-reading`, `break-reading`: add `Ask` alongside existing `Ready` and `Reopen`.

### Answering variants

- `outcome-lead-answer`: add `AnswerQuestion` (`{ _tag: "AnswerQuestion", answer: engineeringText(2000, ...) }`) alongside existing `LeadAnswer` variants (which already include `LeadEscalation`).
- `question-lead-answer` (used by `lead` on `reading` and `proof`): union of `AnswerQuestion` and existing `LeadEscalation`.

### Message kind: `question-answered`

- Name: `"question-answered"`
- Payload (`QuestionAnsweredPayloadSchema`, all fields `telarAudience: "agent"`):
  - `subject: QuestionSubjectSchema`
  - `question: engineeringText(2000, ...)`
  - `answer: engineeringText(2000, ...)`
- Logic-less template (ADR 0003): `"[{{subject}}] Q: {{question}}\nA: {{answer}}"`
- Ack (ADR 0031): `{ kind: "read", within: durationMs(HOUR_MS), onMiss: defaultMissPolicy("chief-of-staff") }`. `seat show` marks delivered messages read automatically. Using `chief-of-staff` on miss matches `ask-brief` and `brief-returned` and guarantees an `all`-bound seat covers any opened `missed-ack`.

## State machines

All three protocols (`outcome`, `reading`, `proof`) store flat top-level optional engine-managed fields (because `telar`'s `$field` resolves top-level keys only):

- `pendingQuestionSubject`: optional `QuestionSubject`
- `pendingQuestionText`: optional `EngineeringText`
- `pendingEscalation`: optional `NonEmptyString` (set to `$cause.fact` when `lead` escalates)
- `questions`: `AnsweredQuestion[]` (`{ fromRole, subject, question, answer }`, default `[]`)

`conversation` adds one optional engine-managed field:

- `escalationRef`: optional `NonEmptyString` (`allowFromParentEffect: true`), so a parent waiting in `*-escalated` matches only the child `conversation` opened for its current escalation via `where: { childField: "escalationRef", parentField: "pendingEscalation" }` (the same correlation pattern `conversation` uses for `clarity`). Existing `conversation` opens and steps do not change.

### `outcome`

New states: `designing-question`, `designing-escalated`, `building-question`, `building-escalated`.

- `builder-ask-designing`: `designing` → `designing-question`
  - needs: `answer([builder], "outcome-design", ["Ask"])`
  - then: set `pendingQuestionSubject` from `subject`, set `pendingQuestionText` from `question`
  - bound: `questions`
- `answer-designing-question`: `designing-question` → `designing`
  - needs: `answer([lead], "outcome-lead-answer", ["AnswerQuestion"])`
  - then: append `{ fromRole: "builder", subject: $field.pendingQuestionSubject, question: $field.pendingQuestionText, answer: $answer.answer }` to `questions`; emit `question-answered` to `builder`
- `escalate-designing-question`: `designing-question` → `designing-escalated`
  - needs: `answer([lead], "outcome-lead-answer", ["LeadEscalation"])`
  - then: set `pendingEscalation` to `$cause.fact`; `open-child` `conversation` for `chief-of-staff` with `escalationRef: $cause.fact`, `escalationQuestion: $answer.question`, `title`, `doneWhen`, `area`, `kind: "subject"`, `notes: []`
  - bound: `escalations`
- `designing-escalation-ended`: `designing-escalated` → `designing-question`
  - needs: `childrenEnded({ protocol: "conversation", where: { childField: "escalationRef", parentField: "pendingEscalation" }, allowEmpty: false })`

The same four steps mirror `building` ↔ `building-question` ↔ `building-escalated`:

- `builder-ask-building` (`building` → `building-question`, bound `questions`): needs only `answer([builder], "outcome-build-result", ["Ask"])`. It does **not** wait for `proof` to be `written`, so the builder can ask while building beside the proof (ADR 0009); submitting `Result` before `proof` is `written` still fails with `UNSATISFIED_NEED` (Story 13).
- `answer-building-question` (`building-question` → `building`), `escalate-building-question` (`building-question` → `building-escalated`, bound `escalations`), and `building-escalation-ended` (`building-escalated` → `building-question`).

Existing `LeadEscalation` self-loops on lead states (`design-review`, `shaped`, `reading`, `merging`, `seen-checking`, `released`, `seen-waiting`, `closing`, `splitting`, `parts-open`, `waiting-parts`) stay unchanged so Story 4 (`$o1` retaining `LeadEscalation` debt while `$c_esc` is open) remains intact.

### `reading`

- Data adds optional caller field `project: NonEmptyString`; `outcome`'s `openReading` passes `project: $field.project` with `seatScopeFromField: "project"`.
- `children` adds `"conversation"`.
- `roleViews` stays `{ architect: blind, verifier: blind, reviewer: blind }`. Because `lead` is not in `roleViews`, `lead` uses its default `lineage` view and is not in `case_bound_roles`. The project's existing scope-bound `lead` seat is therefore automatically eligible on every `reading` case, while `scope`-bound and `all`-bound reader seats remain refused (`SEAT_NOT_ELIGIBLE`, Story 14).
- New states per reader `r` in `{ architect, verifier, reviewer }`: `question-<r>`, `escalated-<r>`.
- Steps per reader `r`:
  - `<r>-ask`: `reading-<r>` → `question-<r>` (needs `answer([r], shape, ["Ask"])`, bound `questions`, sets `pendingQuestionSubject` and `pendingQuestionText`).
  - `answer-<r>-question`: `question-<r>` → `reading-<r>` (needs `answer([lead], "question-lead-answer", ["AnswerQuestion"])`, appends `{ fromRole: r, subject, question, answer }` to `questions`, emits `question-answered` to `r`).
  - `escalate-<r>-question`: `question-<r>` → `escalated-<r>` (needs `answer([lead], "question-lead-answer", ["LeadEscalation"])`, bound `escalations`, sets `pendingEscalation: $cause.fact`, opens child `conversation` for `chief-of-staff` with `escalationRef: $cause.fact`).
  - `escalation-ended-<r>`: `escalated-<r>` → `question-<r>` (needs `childrenEnded` on `conversation` with `where: escalationRef == pendingEscalation`, `allowEmpty: false`).

### `proof`

- `proof` already has `project` in caller data; `outcome`'s `openProof` adds `seatScopeFromField: "project"`.
- `children` adds `"conversation"`.
- `roleViews` stays `{ architect: blind, verifier: blind }`.
- New states: `question-verifier`, `escalated-verifier`.
- Same four steps between `writing`, `question-verifier`, and `escalated-verifier` (`verifier-ask`, `answer-verifier-question`, `escalate-verifier-question`, `escalation-ended-verifier`).

## Who owes the answer and how it reaches the asking seat

1. **Asking seat pauses cleanly**: once `builder` or a reader answers `Ask`, the case leaves its state for `*-question`, so the asking seat holds no open debt while waiting.
2. **Answerer owes on the trail**: `lead` holds the `AnswerQuestion` / `LeadEscalation` debt on that case via its existing `scope: project` seat (zero extra seats spawned).
3. **Escalation round-trip**: if `lead` cannot decide (or `subject === "reserved"`), `lead` answers `LeadEscalation`. The case moves to `*-escalated` (so `lead` has no debt while waiting) and opens a child `conversation` where `chief-of-staff` owes (via its existing `all` seat). When `chief-of-staff` (and `user`, if needed) closes that `conversation`, the case auto-transitions back to `*-question`, restoring `lead`'s `AnswerQuestion` debt and waking `lead`. `lead` reads the closed child `conversation` via its `lineage` view (while any blind reader on `reading` or `proof` never sees it) and answers `AnswerQuestion`.
4. **Delivery to the asking seat**: paying `AnswerQuestion`:
   - records `{ fromRole, subject, question, answer }` in `data.questions` on the asking case (durable across seat relief),
   - emits `question-answered` on the asking case to the asking role (delivered into the asking seat's inbox, including `case`-bound `blind` readers), and
   - returns the case to `designing` / `building` / `reading-<r>` / `writing`, restoring the asking seat's debt so the host wakes it even when nudging strictly on debts and unread messages.
5. **No premature seat close**: while in `*-question` or `*-escalated`, the case remains `phase: Open`, so `endedSeats` does not close or archive the asking seat.

## Bounds

Every cycle passes a bound owned by `lead`:

| Protocol  | Bound name               | Max                           | `onLimit` | Covers                                                                                    |
| --------- | ------------------------ | ----------------------------- | --------- | ----------------------------------------------------------------------------------------- |
| `outcome` | `questions`              | `5`                           | `lead`    | `builder-ask-designing`, `builder-ask-building`                                           |
| `outcome` | `escalations` (existing) | `maxExchangesPerConversation` | `lead`    | `escalate-designing-question`, `escalate-building-question`, plus existing `escalate-*`   |
| `reading` | `questions`              | `3`                           | `lead`    | `architect-ask`, `verifier-ask`, `reviewer-ask`                                           |
| `reading` | `escalations`            | `3`                           | `lead`    | `escalate-architect-question`, `escalate-verifier-question`, `escalate-reviewer-question` |
| `proof`   | `questions`              | `3`                           | `lead`    | `verifier-ask`                                                                            |
| `proof`   | `escalations`            | `3`                           | `lead`    | `escalate-verifier-question`                                                              |

When a seat attempts an `Ask` past its `questions` limit, `telar` emits `BoundLimitReached` for `lead`. `lead` resolves it with `BoundResolution`: `Hold` locks `questions` (dropping `Ask` from the asking seat's variants so it finishes with `Design` / `Result` / `ProofWritten` / `Ready` / `Reopen`), or `Abort` cancels the case.

## Skill, brief, and scenario changes (Step 2)

After architect Go, the same PR will implement:

1. **Messages and protocols**: `QuestionSubject`, `QuestionAsk`, `AnswerQuestion`, `QuestionLeadAnswer`, `QuestionAnsweredMessageKind`, tagged unions for `outcome-design`, `outcome-build-result`, and `proof-written`, `Ask` on reading schemas, and the state/step/bound additions to `outcome`, `reading`, `proof`, and `conversation`.
2. **Scenarios**:
   - Update existing scenario fixtures (`outcome-template.ts`, `pilot-host.test.ts`, etc.) for the tagged union variants (`Design`, `Result`, `ProofWritten`).
   - Add a scenario proving:
     - a `builder` asks a `reserved` question in `designing`, `lead` escalates via child `conversation` → `chief-of-staff` → `user` Brief → closed, `lead` answers `AnswerQuestion`, `question-answered` delivers to `builder`, and `builder` completes `Design`;
     - a `blind` reader (`reviewer`) asks an `order` question on `reading`, `lead` answers `AnswerQuestion` directly, `question-answered` delivers to the blind reader while `visibleCases` stays `[own, outcome]` and sibling readings stay hidden, and the reader completes `Ready`;
     - hitting the `questions` bound emits `BoundLimitReached` for `lead`, and `Hold` removes `Ask` while letting the seat finish.
3. **Skill and brief**:
   - Edit `skills/guild/SKILL.md`: delete the `bb thread tell` exception for chief of staff and delete "Ask the chief of staff instead"; document `Ask`, `AnswerQuestion`, `question-answered`, and `LeadEscalation` as the only way to ask a question.
   - Remove `- Chief of staff thread: {{chiefOfStaff}}` from `scripts/pilot/seat.ts` seat briefs (keeping `chiefOfStaffThread` in `pilot-host.ts` for host-to-chief-of-staff nudging) so seats do not carry an off-trail address.

## Trade-offs and open points for architect review

1. **In-case Q&A vs child case**: Builder/reader → lead questions live on the asking case because pinned `telar` (`0b37a39`) hides children from `ViewKind::Blind` seats. Lead → chief-of-staff escalations reuse `conversation` child cases verbatim.
2. **Breaking shape tag on three structs**: `outcome-design`, `outcome-build-result`, and `proof-written` gain `_tag` (`Design`, `Result`, `ProofWritten`, plus `Ask`) to fit telar's one-shape-per-`(state, role)` rule, matching `shape-reading`, `proof-reading`, `break-reading`, `outcome-lead-answer`, and `talking-answer`.
3. **Existing `LeadEscalation` self-loops**: Kept unchanged on existing lead states to preserve Story 4; new `*-question` states use `*-escalated` so `lead` wakes cleanly on conversation close.
4. **Brief cleanup**: Confirm whether removing `Chief of staff thread` from `scripts/pilot/seat.ts` seat briefs should ship in Step 2 alongside the `SKILL.md` edit.
