# Seven roles, and the hub's four jobs go to four places

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 6.

On 2026-11-27 the User (Aitor) chose seven roles: **chief of staff** (the one seat facing the User), **lead**, **builder**, **verifier**, **reviewer**, **architect** and **maintainer**.

operator had a hub role with four jobs, and its coordinating layers were redefined four times, each change leaving patch rules behind. guild has no hub. Its four jobs go to four places:

1. the `conversation` protocol ([ADR 0008](0008-the-user-talks-to-guild-through-conversations-with-the-chief-of-staff.md));
2. delivery by debts, through the trail;
3. the machine's priority role ([telar ADR 0015](https://github.com/aitoroses/telar/blob/main/docs/adr/0015-the-machine-is-an-installation-of-std.md));
4. a class for deciding as the User when the User is away, which never covers the four reserved classes: money, credentials, messages to people, and what cannot be undone.

All of this is configurable.

The words hub, notice, callback, tell and wake are retired.

## Status

Amended

## Amended

Successor: [ADR 0073](0073-an-area-is-a-long-lived-case-with-its-own-seat-architect-and-topics.md).

The successor adds three roles, `area`, `area-architect` and `topic`, each with typed debts.
