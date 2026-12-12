# Ladders start conservative and calibrate on guild's own corrections

2026-11-27 · the User's design record, decision 76, which supersedes decision 74(a).

Decision 74(a) planned a **decision-level shadow**: before going live, guild's judgments and reactions (CI triage, merge-blocking findings, split, routing, alerts) would run over operator's real history, where the truth is known from what happened, to calibrate ladders and thresholds.

On 2026-11-27 the User replaced it with decision 76: ladders start with **conservative thresholds**, which escalate more, and are calibrated live from guild's own corrections ([ADR 0022](0022-corrections-are-classified-facts.md)). Decision 76 was taken together with the clean-room decision ([ADR 0001](0001-guild-is-rebuilt-from-its-spec-in-a-clean-room.md)), under which nothing from operator enters guild except distilled evidence.

## Consequences

- Early on, more questions climb to stronger seats or to the User.
- The proof level that replays real recordings records guild's own trails, starting with the pilot ([ADR 0032](0032-three-levels-of-proof.md)).

## Amended

Successor: [ADR 0117](0117-the-user-seat-owes-nothing-and-the-chief-of-staff-answers-for-the-user.md)

The top rung of `design-size` and `seen` ladders is `chief-of-staff` (`chief`), never `user`, so judgment ladders never leave a debt on the `user` seat.

## Status

Amended
