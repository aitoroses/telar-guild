# Each message kind is a schema and a logic-less template

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 5, 57 and 61; [telar-proto#28](https://github.com/aitoroses/telar-proto/issues/28).

On 2026-11-27 the User (Aitor) chose that every message kind is an Effect Schema plus a logic-less template, validated when it is sent, over prose messages checked by a lint. Templates have no expression language. Data goes in the schema's fields, never in the prose. A message that does not fit its schema is refused when sent, so no message lint is needed.

Messages travel in English. What a person reads is rendered in their language. The user interface is in English (decision 57).

The instructions an agent gets for a debt are generated from the schema of the answer it owes: each field's description, examples, limits and audience (decision 61). A message gets better by improving its schema.

## Why

In operator, messages pasted between sessions were cut, quoted wrong, sent to the wrong place or read as a stop. A typed message that travels through the trail removes the pasting, and a schema checked at the boundary removes the lint.

## Consequences

- Only what moves into guild is polished. The inventory of travelling texts (telar-proto#28) lists what to rewrite as each piece moves.
- Texts a person reads use the Brief ([ADR 0029](0029-every-text-a-person-reads-is-a-brief.md)).

## Briefs to seats are worded neutrally

2026-11-28 · lessons from building Milestone A.

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose that what a seat is asked to do (an order, a reading) comes only from guild's template for its message kind, worded neutrally: it names what to check and what holds, not what to attack. A provider's content filter stopped two reviewers, one asked to "find how it breaks" and one whose checklist listed authority and provenance. A seat refused this way is re-seated from the template ([ADR 0005](0005-seating-and-account-pools-replace-the-roster.md#fresh-seats)).

## Status

Accepted
