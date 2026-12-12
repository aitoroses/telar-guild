# Named profiles for shared turns

## Status

Accepted

Extends ADRs 0078 and 0101 for telar #599.

## Decision

A team opts in one role at a time by naming profiles under `machine.roles`. Each profile fixes an account reference, runtime and concrete settings. Guild expands these names into Telar runtime seating before deriving grants. Admission rejects a second seat for the same role, unknown references and duplicate accounts. Profiles that share a spending group must be adjacent and use identical runtime settings.

Guild resolves the existing scoped routing rules for each attempt. A route can reorder and narrow the profiles available to a role. A target must preserve the profile's model and use supported settings. Guild excludes disabled accounts, respects area restrictions and only returns accounts still offered by the host. A shared seat can use only accounts eligible for every active case. The first case sets preference among them.

## Consequences

The shared installation checks its own grants and chooses an account within the first eligible group. Runtime credentials stay with the adapter. A team can keep the existing runner for any role it has yet to migrate.
