# A due hold is a debt on the chief of staff

2026-12-12 · outcome c-000330 (design f-012801, go f-012827). Amends [ADR 0102](0102-a-held-note-waits-on-the-trail-for-the-cases-it-names.md).

A held note used to end in `due`, a final state, and the `due` step sent the chief of staff one `note-due` message. A missed or misread message left queued work that nobody owed: the hold had ended and the trail showed nothing to do.

- **`due` is the chief of staff's turn.** The `hold` protocol has the states `holding`, `due`, `ordered` and `dropped`, and only `ordered` and `dropped` are final. The host still takes `due` on the pass that ends the last case in `after`, with no effect. From `due` every step is a required answer of the chief of staff, so telar opens a debt on the chief's seat: `telar show` lists it, it wakes the seat, and it stays until the chief answers.
- **The chief answers `hold-answer` with one of four variants.** `Order` and `OrderPart` end the hold `ordered` and open the outcome for the lead under the root conversation, the same child the conversation's `Order` and `OrderPart` open ([ADR 0118](0118-the-chief-orders-work-by-spec.md)). `Hold { after }` returns the hold to `holding` with new cases to wait for. `Drop { reason }` ends it `dropped`. The optional `Drop` from `holding` stays as it was.
- **`note-due` is deleted.** The debt carries the hold's title, note and `after`, so a message beside it would be a second wake for one event ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
- **Re-holding is bounded.** `holding` and `due` form a cycle, and telar refuses a cycle without a bound. The `rehold` step shares the bound `reholds` (at most 10, on the chief of staff). Past it the chief resolves the bound, then orders or drops the note.

## Why

`guild`'s turn check ([ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md)) refuses a state whose required answers come from a role that is not its turn, so declaring `due: [chief-of-staff]` and making every step out of `due` required makes a due hold with no debt impossible to build, not only unlikely.

`Order` and `OrderPart` on the hold take the conversation's order fields without `decisions`. The two contracts share one builder, so they cannot drift. The chief records decisions on the conversation, so the hold needs no decisions field and its data gains no field.

## Consequences

- Hold data gains no field, so no upcaster is needed. Open `holding` holds adopt the release and owe the chief on their next `due` pass.
- Holds that ended in the old final `due` stay closed. Their `note-due` was delivered, and replay checks each recorded fact against the spec it was written under, so a trail that holds a `note-due` still replays.
- The `Hold` talking answer keeps its 2,000-character note, now because the debt shows the note.

## Status

Accepted
