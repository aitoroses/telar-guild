# A held note waits on the trail for the cases it names

2026-12-08 · outcome c-000602 (design f-022067, go f-022087, reprove f-022183), from c-000577, which closed at 22:41Z while the order queued behind it waited ten minutes for the User to ask.

The chief of staff kept queued work as notes on a conversation ("ordered when X closes"). Nothing on the trail tied a note to the cases it waited for, so when those cases ended nothing woke the chief. The queued order went out only when a person asked how things were going.

- **The held note is its own answer, `Hold`.** On a root conversation the chief of staff answers `Hold { understood, after }`, with `after` the case ids the note waits for. `Note` keeps its shape and its meaning: it is appended to the notes and opens nothing.
- **Each held note is a `hold` case.** The `hold-note` step appends the note to the conversation's notes and opens a `hold` child for the chief of staff with the conversation's title, the note and `after`. The child has two states, `holding` and `due`, and one step that no role owes.
- **telar's `casesEnded` need wakes the chief.** The `due` step leaves `holding` once every case in `after` has reached a final state, the same need the outcome's `awaited` step uses ([ADR 0098](0098-a-builder-that-waits-on-another-case-answers-await.md)). telar re-evaluates every case that names an ended case, so the step is taken on the pass that ends the last one. It emits one `note-due` message to the chief of staff with the title, the note and `after` as typed case refs.
- **The chief's `Drop` ends a hold that cannot come due.** telar does not check that a named case exists or can end, and a hold that names its own conversation waits for a case that waits for it. The optional `drop` step takes the hold from `holding` to `dropped` on the chief of staff's `Drop { reason }`, and sends nothing. It plays the part the lead's `Stop` plays in the outcome's `awaiting` ([ADR 0098](0098-a-builder-that-waits-on-another-case-answers-await.md)), and `telar explore` needs it: without it a hold on such a case has no way to move.

## Why

telar chooses a step by the answer's tag and refuses two steps that answer the same variant from one state, and no effect can depend on whether an optional field is present. An optional `after` on `Note` would need a conditional effect telar lacks, or a hold for every note, where an empty `after` would end at once and wake the chief on its own note. A separate tag leaves a plain note exactly as it was.

One case per held note gives each note its own wait: `casesEnded` reads one field on its own case, and one conversation queues several notes waiting on different cases. A list on the conversation would need a per-item wait, a second mechanism.

`conversation-answered` was not reused for the wake: it reports what an answer recorded and carries no typed case refs. `note-due` says queued work is now due and carries `after` as typed refs ([ADR 0029](0029-every-text-a-person-reads-is-a-brief.md)).

The design needs no telar change, and conversation data gains no field, so no upcaster is needed ([ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md)).

## Consequences

- A conversation with a hold still waiting stays in `closing` until the hold is due or dropped, because `finish` needs its children ended. The chief can reopen-close.
- Escalations accept no `Hold`: only root conversations queue work.
- A held note cannot be edited. Dropping it is the only way to end it early.
- Conversations already open adopt the release on a host pass, like any open case whose data, state and checks fit the new version ([ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md)). Conversation data gains no field, so an open conversation fits, and once adopted it can answer `Hold`. A conversation that stays on its old version is listed under `pinned cases` in `telar status`, with the reason.
- Notes already queued on a live trail are not migrated: they stay plain notes and wake no one. The chief re-records each one as a `Hold`, on its own conversation once that conversation has adopted the release, or on a new or adopted root conversation if its own stays pinned.
- `Hold` takes a note of at most 2,000 characters, the limit `note-due` carries, so a note the wake cannot carry is refused when it is held, not on the pass that ends the awaited case.

## Status

Accepted
