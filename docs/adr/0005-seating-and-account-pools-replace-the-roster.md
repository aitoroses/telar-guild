# Seating and account pools replace the roster

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 7.

On 2026-11-27 the User chose **seating** over operator's roster. In operator, who sat in which role, on which account and model, was written into rule text and patched by hand when quotas ran out.

- Seating says which model and effort sit in each role. Changing a model is a configuration change.
- Accounts are a pool per provider, with caps and constraints.
- The machine's priority role leases an account to a seat, and moves it when quota runs out ([telar ADR 0015](https://github.com/aitoroses/telar/blob/main/docs/adr/0015-the-machine-is-an-installation-of-std.md)).
- A seat keeps its identity and its debts across moves, because messages address roles and cases, not threads.

In guild, seating replaces the word roster. telar keeps the roster part as the name for the part of a version that holds seats and caps and applies to every case at once ([telar ADR 0009](https://github.com/aitoroses/telar/blob/main/docs/adr/0009-a-version-has-a-cases-part-and-a-roster-part.md)).

## Fresh seats

2026-11-28 · lessons from building Milestone A.

On 2026-11-28 the maintainer, on the User's order to learn from the build, chose three rules for when a seat is replaced:

- **A fix round always gets a fresh seat**, with the original brief, the readings' answer and the branch. Keeping the old seat is never a judgment call.
- **A seat's context is measured,** with a limit in seating. A long build hands off at a PR boundary, with a note, once its seat passes the limit. Builders passed 200,000 tokens within an hour, inside one ticket.
- **A seat the provider refused is re-seated once** from the same template, without a person. A second refusal is a debt of the lead.

## Status

Amended

## Amended

Successor: [ADR 0078](0078-scoped-routing-and-account-definitions-live-in-team-configuration.md).

The successor separates declared accounts (`accounts[]`) from scoped routing preferences (`routing[]`) in `telar.config.ts` and projects both into adopted `rules`.
