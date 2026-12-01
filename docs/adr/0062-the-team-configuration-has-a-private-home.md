# The team configuration has a private home

User, 2026-11-29 · C7 and [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 2b, 4b, 4c, and 77a.

The team's areas, projects, seating, accounts, and machines live only in its private `telar-guild-config` repository under [ADR 0035](0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md). Guild holds none of this team configuration.

G1 #3 (A3.1) moves the team's configuration from `pilot/` to `telar-guild-config`.

## Status

Amended

## Amended

Successor: [ADR 0076](0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md).

The configuration's private home is now the person's Home Repo, which holds `telar.config.ts` and `telar.lock` beside their own context.
