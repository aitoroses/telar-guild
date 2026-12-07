# A case-bound seat's dialog becomes a consult

2026-12-06 · User decision (2026-12-05, the production-ready design F8, outcome 13).

Amended in place 2026-12-06: a consult ends itself on its asker's `Withdraw`, and the owner's `Close` is gone (guild on telar 0.21.0).

A seat's provider dialog used to block its case until a person clicked, because the runner read only the thread's status. A builder, verifier or reviewer that asks a question now opens a consult that a named role owes, and the answer goes back into the dialog:

- **The asker's answer gains `Ask` and `Withdraw`.** The builder's `outcome-build-result`, the verifier's `proof-written` and `proof-reading`, and the reviewer's `break-reading` carry `Ask {interaction, questions}` and `Withdraw {interaction, resolution}`. `proof-written` becomes a union, so the written proof is `Written {scenarios, checks}`.
- **`Ask` opens a `consult` and waits.** On the outcome, `ask` moves `building` or `proving` to `consulting`, sets `consultAsk` to the answer's fact and `consultFrom` to the state it came from, and opens a `consult` child. On a reading, `ask` moves `reading-verifier` or `reading-reviewer` to `consulting-verifier` or `consulting-reviewer`. `consult-answered` returns automatically once the consult whose `ask` equals `consultAsk` ends, so an older consult never returns the case for a newer question. Each case relays at most 10 questions (`consults`, owed by the lead on its limit).
- **Who owes it follows the asker's role.** The architect owes a builder's question: it answers `Answer` or `Forward`s it to the lead when the best answer changes `doneWhen` or scope. The lead owes a verifier's or reviewer's question, never the architect, because readers are blind ([ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md)). The lead escalates with `LeadEscalation` from `consulting` only for the reserved classes or to stop the outcome.
- **`consult` states.** `asked` (the owner owes `Answer` or `Forward`), `lead-asked` (the lead owes `Answer`), `answered` and `withdrawn`. A consult moves to `withdrawn` by itself once its parent's `consultAsk` no longer names its `ask`. `Answer {answers: [{questionId, choice?, text?}], decisions}` records its answers and its decisions on the consult ([ADR 0084](0084-decisions-are-typed-answer-fields-recorded-on-their-own-case.md)).
- **The runner relays only questions, only from case-bound seats.** Each poll, the bb runner lists the thread's interactions. On a builder, verifier or reviewer thread, the first pending `user_question` becomes `Ask` on the seat's binding case through `RunnerReport.answers` ([telar ADR 0056](https://github.com/aitoroses/telar/blob/main/docs/adr/0056-a-runner-relays-its-seats-answers-through-the-answer-path.md)), and the holder records `relayedInteraction`. Once the `consult-answer` query returns the consult's answers, the runner runs `bb thread interactions answer` with each chosen label's option value and each text. It clears `relayedInteraction` only once bb takes the answer, so a failed call is retried on the next pass and never relayed as a new `Ask`. The `Ask` clips each option label to 200 characters and numbers it until it differs from every earlier label, numbered ones included, and the answer maps labels back the same way, so each label names one option. A chosen label that names no option, or more than one, is never sent: the dialog moves to `skippedInteraction` and is shown as pending. A dialog no longer pending in bb is relayed as `Withdraw`. When the `consult-state` query shows that the dialog's newest consult ended `withdrawn` while the dialog is still pending, because a `Withdraw` on the trail ended it, the runner clears `relayedInteraction`, and a dialog still pending is relayed again as a new `Ask` on the next pass. A refused relay moves the dialog to `skippedInteraction`. Every other pending dialog, and any dialog on a lead, architect or User-facing thread, only sets `pendingInteraction` to its kind: the runner never approves, grants, denies or answers it.
- **The default answer rule.** The system answers its own doubts. The default answer is the one that keeps the system's quality and health, the best design, within the outcome's `doneWhen` and `outOfScope`, with the decisions already on the trail applied. The builder, architect and lead guides carry it, and so does the guild skill. A doubt the rule settles ends as a `Decision` on the asker's answer, never as a consult.

## Why

telar admits a case-bound seat only on its own case, so the asker cannot answer on the consult. `Withdraw` therefore goes on the asker's case, which returns at once and sets `consultAsk` to `none`. The consult ends itself in the same batch through a need on its parent's field (`parentField`, telar 0.21.0): `withdrawn-by-asker` from `asked` and `forwarded-withdrawn-by-asker` from `lead-asked`, so the owner owes nothing on a moot consult.

The `consult-answer` and `consult-state` queries live in `modules/world`, beside the runner that reads it, because `world` sits below `queries` in the module seams.

## Consequences

- While consulting, the asker owes no waiting debt and is not woken (the lead amended the order's invariant to this on 2026-12-06). It holds one debt that is not waiting, `Withdraw`, because telar 0.17.0 lists every answerable step as a debt, but telar binds and wakes a seat only for a waiting debt.
- A dialog that expires before its consult is answered is withdrawn, and the answer stays on the trail for the asker's next wake.
- Project-bound seats' dialogs are shown as `pendingInteraction` and stay the User's.

## Status

Amended

## Amended

Successor: [ADR 0096](0096-every-question-is-an-ask-and-the-runner-redirects-every-dialog.md).

The successor removes the relay, the answer back into the dialog, the `consult-answer` and `consult-state` queries, the `interaction` field and the `parentField` withdraw steps. `Ask`, `consult`, its owners and the default answer rule stay.
