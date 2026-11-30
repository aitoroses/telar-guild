# An answer on an escalation reaches its lead as a message

Architect, 2026-11-30, from the S4 acceptance run's incident 7 (a chief-of-staff `Reply` on a lead's escalation changed nothing the lead's seat owed or had unread, so the host saw the same work digest and marked the seat stuck).

1. **An escalation conversation is scoped to the escalating outcome's project.** `LeadEscalation` and `LoopEscalation` open the conversation with `project` set from the outcome and use it as the seat scope, so the project's lead seat is eligible on it.
2. **`Note`, `Reply`, `Order` and `CloseRequest` emit `conversation-answered` to `lead`.** The payload is the conversation's title and what the answer recorded. The message is unread work for the lead, so its digest changes and the host wakes it. The message declares no ack, because the wake comes from it being unread, and a message no seat received must not miss.
3. **The emit has no guard.** telar allows one step per answer variant from a state and has no conditional effect, so a guarded copy of these steps cannot exist. On a conversation with no scope the message is recorded and reaches no seat.

## Consequences

- A lead that escalates is woken by every answer on its escalation, without an off-trail message.
- A root conversation records a `conversation-answered` message on each of these answers, delivered to no seat while it has no scope. A root conversation opened with a project scope would reach that project's lead.

## Status

Accepted
