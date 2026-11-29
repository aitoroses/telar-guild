# The User talks to guild through conversations with the chief of staff

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 9.

On 2026-11-27 the User (Aitor) chose a `conversation` protocol as the one place where the User and guild talk. Its states are open → talking ⇄ waiting-on-you → closing → closed. Its data is kind, title, doneWhen, area, notes and decisions.

- The chief of staff answers each debt with typed verbs: note, decide, order, ask and reply. After each exchange it records what it understood, so a new seat continues without memory loss.
- Children report through the trail, with no relays. A decision is an answer that pays a debt, and telar delivers it to whoever owes the next step. When the chief of staff orders an outcome, the child outcome carries the governing decisions as data its opening may set, and its lead owes its own answer ([telar ADR 0025](https://github.com/aitoroses/telar/blob/main/docs/adr/0025-a-case-opens-with-caller-data-and-engine-managed-fields-apart.md)).
- A conversation cannot close while it has open children, so done means delivered.
- A conversation is opened by the User, by a ritual on its cadence, or by the chief of staff when a lead needs the User. Questions reach the User only this way.
- A **ritual**, such as a weekly review, is a series of cases, each following the last, so context carries over.

## Why

In operator, decisions were relayed by hand between sessions, and relays lost or misquoted them. A conversation's children are cases, so the trail carries their results back.

## Later refinements

- A conversation with no children may close ([ADR 0045](0045-a-conversation-may-close-with-no-children.md)).
- The loop between talking and waiting-on-you is bounded ([ADR 0046](0046-a-conversations-exchanges-are-bounded.md)).

## Status

Accepted
