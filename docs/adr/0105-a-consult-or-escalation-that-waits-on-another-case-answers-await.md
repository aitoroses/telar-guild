# A consult or escalation that waits on another case answers Await

2026-12-08 · outcome c-000640 (design f-023485, go f-023502), from the live consult on c-000637, whose lead was marked stuck while the escalation it waited on was open to the User. Extends [ADR 0098](0098-a-builder-that-waits-on-another-case-answers-await.md) to two more shapes.

A lead owed the answer to a forwarded consult, but the answer depended on an escalation to the User. The consult still counted as owed, so the host woke the lead, the lead had nothing to do, and after two wakes the nudge rule marked it stuck. [ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md) made a debt standing when none of its variants moves the case. This debt has moving variants, so it stayed owed.

- **The consult's owner answers `Await`.** `consult-answer` gains `Await` with `cases`, `reason` and `decisions`. From `asked`, the architect or the lead, whichever the `owner` field names, moves the consult to `awaiting`. From `lead-asked`, the lead moves it to `lead-awaiting`. The consult records `awaits` and `awaitReason`. Each `Await` is bounded at 10 per consult.
- **Two awaiting states, not one.** Each returns to the state it left with no guard: `awaited` goes from `awaiting` to `asked`, and `forwarded-awaited` from `lead-awaiting` to `lead-asked`, once telar's `casesEnded` need sees every awaited case final. Both clear `awaits`. The same owner owes the same answer again, and the host's normal nudge wakes it. A single state with a from-field would need a compare guard on each return step.
- **The owner may still close an awaiting consult.** The optional steps `architect-closes-awaiting`, `lead-closes-awaiting` and `forwarded-closed-awaiting` go to `withdrawn` and clear `awaits`. Being optional, they open no debt, so both awaiting states stay `"system"` turns and `checkTurns` accepts them.
- **The escalation's chief of staff answers `Await`.** The escalation's talking answer gains `Await` with `cases` and `reason`. It moves the escalation from `talking` to `awaiting`, records `awaits` and `awaitReason`, appends the reason to the notes and tells the lead the reason with `conversation-answered`. The step shares the `exchanges` bound. `awaited` returns it to `talking` on `casesEnded`.
- **The chief of staff may close an awaiting escalation.** The optional step `close-awaiting` takes `CloseRequest` from `awaiting` to `closing` with the same effects as from `talking`: it tells the lead the reason, and it clears `awaits`. It has no bound, so a wait that can never end has a way out even when `Await` spent the last exchange. Being optional, it opens no debt, so `awaiting` stays a `"system"` turn. It is the escalation's one way out of `awaiting` besides the awaited cases ending.
- **The escalation's talking answer has its own contract name, `escalation-talking-answer`.** A contract name is one schema, and the root conversation's `talking-answer` has no `Await`.
- **The root conversation keeps `Hold`.** Its `talking` is already standing ([ADR 0095](0095-standing-conversation-and-area-steps-owe-nothing.md)), and `Hold` is its wait ([ADR 0102](0102-a-held-note-waits-on-the-trail-for-the-cases-it-names.md)). An `Await` there would be a second way to wait ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
- **Guides name `Await`.** The lead's, the architect's and the chief of staff's role guides and the guild skill name `Await` as the way to wait on another case.

## Why

The wait has to be on the trail for the host to stop owing it and to know when to owe it again. `Hold` was rejected for the escalation: it opens a hold child and leaves `talking` owed, so the chief of staff would still be woken. A nudge exception in telar was rejected by the order. Reusing the outcome's `Await` and `casesEnded` needs no telar change.

## Consequences

- A consult or escalation that never answers `Await` takes exactly the steps it takes today.
- Nobody owes a consult or escalation while it is awaiting, so the host neither wakes nor marks its owner stuck.
- The wait is not automatic: a lead whose `LeadEscalation` blocks a consult still answers `Await` on the consult.
- telar does not check that an awaited id exists. On a consult, the owner's optional `Close` is the way out of a wait that can never end. On an escalation, the chief of staff's `CloseRequest` closes it.
- Readings, judgments and the outcome's lead debts gain no `Await`.
- Consults and escalations already open have no `awaits` field. No upcaster is declared, so they keep their opening spec version and cannot answer `Await` ([ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md)).
- The scenarios `guild/story-12-consult-awaits-escalation`, `guild/story-12-architect-consult-awaits-escalation`, `guild/story-12-escalation-awaits-case` and `guild/story-2-root-conversation-keeps-hold-only` prove it. `guild/story-12-escalation-closes-a-wait-that-cannot-end` proves the close from a self-await that spent the last exchange. Its mutant, without `close-awaiting`, stays in `awaiting`.

## Amended

Successor: [ADR 0106](0106-escalation-and-consult-upcasters-and-upcaster-ci-check.md).

Adds `guild/upcaster/escalation/1` and `guild/upcaster/consult/1` so already-open consults and escalations adopt the `awaits` schema with `awaits: []` instead of staying pinned on their opening spec version.

## Status

Superseded

## Superseded

Successor: [ADR 0109](0109-guild-on-the-ideal-experience-escalation-target-build-slot-and-generic-wait.md).

Per-shape `Await` variants, `awaiting` states, and `escalation-talking-answer` were deleted in favor of telar's generic `telar wait`.
