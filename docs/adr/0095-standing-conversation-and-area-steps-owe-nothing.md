# Standing conversation and area steps owe nothing

2026-12-07 · Lead decision on the order for standing conversation steps, from the architect's design.

An open area and a talking conversation are standing states. Their steps no longer open a debt, so they stop waking the chief of staff when nothing changed:

- **Optional steps.** On a root `conversation`, every step from `talking` (`exchange`, the `decide-*` and `ask-*` routes, `order-outcome`, `delegate` and `begin-close`) is `optional`. On the `area`, `open-topic` and `begin-close` are `optional`. telar 0.23.0 never lists, waits on or wakes for an optional step, and still accepts its answer.
- **Escalations stay owed.** On an `escalation`, the same steps keep their debts, because the lead's outcome waits on the chief of staff's answer ([ADR 0071](0071-an-answer-on-an-escalation-reaches-its-lead-as-a-message.md)).
- **A User reply tells the chief of staff.** `user-answers` emits `conversation-answered` to `chief-of-staff` with the conversation's title and the reply. `UserReply.reply` is engineering text, so it fits the message's `said` field.
- **area-opened.** The area starts in `opening` and its `start` step moves it to `open` and emits `area-opened` to `chief-of-staff`, and to `area` on a multi-area team. The message has ack `none`, and it tells the seat that the User talks to it here and that `OpenTopic` on this case opens a topic.
- **No length cap on carried ids.** `area-opened.area` and `conversation-answered.title` take any non-empty string, because area ids and conversation titles have no cap. The chief-of-staff guide says conversation and area answers are never owed.

## Why

A standing conversation owed `talking-answer` for as long as it lived, so every change on it re-woke the chief of staff with nothing to do. Optional steps end those empty wakes.

Two signals came from those debts. A User's reply showed up only as a changed debt list, so it now arrives as a message. The area's `area-answer` debt was what spawned the chief of staff and the area seats on a fresh installation, so `area-opened` now does that. With only the optional flags, the zero-`initialCases` and multi-area host tests spawned no chief of staff.

## Consequences

- A fresh installation's chief of staff starts with one unread `area-opened` message and no debt. Its `telar show` guide no longer lists the area, and it still answers `OpenTopic` on the area case named by the message.
- A seat that ends its turn without reading `area-opened` is told it still has unread work.
- Areas already open on a live trail stay in `open` and get no `area-opened` message.

## Status

Accepted
