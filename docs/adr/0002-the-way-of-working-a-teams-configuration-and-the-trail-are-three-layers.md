# The way of working, a team's configuration and the trail are three layers

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 2 and 4.

On 2026-11-27 the User (Aitor) chose to split guild into three layers:

- **`telar-guild`** holds roles, protocols, message templates, classes, generic world adapters and docs. It is shareable and agnostic, encodes how the work is done, and names no person, company, account or machine.
- **`telar-guild-config`** holds one team's areas, projects, seating, accounts, machines and preferences. It is typed, and guild validates it at start and reports typed errors.
- **The trail** is what runs.

operator, the predecessor, mixed the way of working with one person's settings, so it was tied to one person, one machine and one tool and could not be shared with the User's teams. With the layers apart, the User shares guild with a team by giving it the package and letting it write its own configuration. The repository names were proposed by the User.

## Consequences

- A personal setting never enters `telar-guild`. If a rule needs one, the configuration schema gains a field.
- The configuration has its own CI, which validates it and runs guild's scenario pack against it ([ADR 0033](0033-every-scenario-starts-from-a-configuration.md)).

## Status

Amended

## Amended

Successor: [ADR 0072](0072-guild-ships-adapters-for-tools-std-does-not-ship.md)
