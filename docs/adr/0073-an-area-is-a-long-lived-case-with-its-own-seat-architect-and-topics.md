# An area is a long-lived case with its own seat, its architect and its topics

The User, 2026-11-30 (W66). Amends [ADR 0004](0004-seven-roles-and-the-hubs-four-jobs-go-to-four-places.md).

The User's model: areas open the topics the User talks in, each area has an architect the User aligns with on architecture, topics isolate conversations and needs, the area architects answer for quality and order, and the areas hold the context of everything that is happening and order work to the leads. Areas and their architects are long-lived.

1. **The `area` protocol is the spec's root.** `telar host` opens one area case per `areas[]` entry. An area case opens topics, which are `conversation` children, through its `open-topic` step. Only the User closes an area, and it closes when its topics have ended.
2. **Three new roles.**
   - `area`, the area seat. It holds one area's context and opens its topics. `user` and `chief-of-staff` may also open a topic. An answer that relays the User's words names the User's message in `heard`. Single-area teams (`areas.length <= 1`) omit `area` from `open-topic` and route `OpenTopic` directly through `chief-of-staff` without spawning a redundant `area` seat.
   - `area-architect`. It answers for quality and order across one area.
   - `topic`. It holds one conversation with the User.
3. **Two roles because two bindings.** The area architect and the lead's architect bind by different keys: the area case, and the outcome's project. A role has one binding ([telar ADR 0049](https://github.com/aitoroses/telar/blob/main/docs/adr/0049-a-seat-binding-is-a-key-the-role-chooses.md)), so the area architect is its own role and `architect` stays the lead's architect.
4. **Every role declares its binding** in `GUILD_ROLE_BINDINGS`, which guild compiles into `roster.bindings`. `area` and `area-architect` bind by ancestor `area`, `topic`, `builder`, `verifier` and `reviewer` by case, `lead` and `architect` by field `project`, and `user`, `chief-of-staff` and `maintainer` by all.

Each job of the area seat is a typed debt in a protocol, not a rule in prose. This is what ADR 0004 asked of the hub it retired.

## Consequences

- A seat bound to area A is refused on area B's cases (`SEAT_NOT_ELIGIBLE`).
- Later changes move the conversation's counterpart from the chief of staff to the topic seat, and the design and the go from the builder and the lead to the lead's architect.

## Status

Accepted
