# Every question is an Ask, and the runner redirects every dialog

2026-12-07 · Lead decision on the order for no dialogs, from the architect's design.

A seat asks only through its own answer. No provider dialog reaches a person or becomes a consult:

- **The runner redirects every question.** Each poll, the bb runner answers the first pending `user_question` on any seat, of any role, whose id is not in the holder's `redirectedInteractions`. It makes one `bb thread interactions answer` call with `--text <id>_custom=<text>` for each base question, because bb takes free text only on the `<id>_custom` question it adds beside each one. On a chief-of-staff, area or topic seat the text points at the conversation's `Ask`, such as `AskNonReserved`. On every other seat it is: "No dialogs here. Decide by the default answer rule and record it in decisions. If the rule does not settle it, answer Ask with telar answer (telar show gives the shape)." A call bb accepts adds the id to `redirectedInteractions` and the number of base questions to `redirectedQuestions`. `redirectedInteractions` keeps only the ids bb still lists, so a redirected question is never answered twice and the field does not grow. A call bb refuses changes no holder field, so the next poll tries again. A redirected question bb still lists is not shown as pending. Every other pending dialog only sets `pendingInteraction` to its kind: the runner never approves, grants, denies or answers it.
- **Each role has one question path.** A builder answers `Ask`, which the architect owes. A verifier or reviewer answers `Ask` on its case, which the lead owes. The lead answers `LeadEscalation`. The architect asks no one: it decides by the default answer rule and `Forward`s a builder's consult to the lead. The chief of staff, an area and a topic ask the User with the conversation's `Ask`. Every role guide and the guild skill say so.
- **`Ask` and `Withdraw` name no dialog.** The `interaction` field is gone from `Ask`, `Withdraw` and the consult's data. A question's `id` is a short id, such as `q1`, that the owner's answer names.
- **The owner closes a withdrawn consult.** The asker's `Withdraw` still returns its case at once and sets `consultAsk` to `none`, and the consult stays where it is. Its owner answers `Close {reason, decisions}`: `architect-closes` and `lead-closes` from `asked`, and `forwarded-closed` from `lead-asked`. Each moves the consult to `withdrawn` and records `closeReason`.
- **A builder finds a Reopen's findings in `telar show`.** The builder's view already holds its outcome's `data.priorFindings` and each child reading's `data.findings`. The builder guide and the guild skill say where to look.

## Why

A consult whose steps held a `parentField` need made its owner's debt not waiting. telar's `case_waits_on` returns false when any step from the case's state has an unmet need other than an answer, so the host never told the owner, and the consult stalled until a person looked. Removing the automatic withdraw leaves every step from `asked` and `lead-asked` waiting only on the owner's answer. A case-bound asker cannot answer on the consult child, and telar has no effect that ends a child, so after an explicit `Withdraw` only the owner can end the consult: `Close` is that act. `Close` carries no `parentField` guard, because any such need would bring the stall back.

The relay turned a provider dialog into an `Ask`, then wrote the consult's answer back into the dialog. A seat that writes `Ask` itself needs none of that, and a second path to the same consult is a defect ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).

## Consequences

- The owner of a withdrawn consult is told once and answers `Close`. The `Close` guide says to close only a consult its asker withdrew.
- `relayedInteraction`, `skippedInteraction` and `relayRefused` holder keys on seats that existed before this change are left in place and read by nothing.
- A consult opened under an earlier spec version keeps its own version's steps.

## Status

Accepted
