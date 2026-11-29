# A project is a configuration file built from composable kinds

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 8, 41 and 42.

On 2026-11-27 the User (Aitor) chose that a **project** is a file in the team's configuration: its repos, done-when, limits, whether it is production-ready, and its area. Its work is `outcome` cases run by its lead. An **area** is a field and a configuration folder, and a section in a client such as bb, not a layer of roles. The words card and lane are retired.

**Project kinds** are composable presets, written as functions in guild. A project is its kinds plus overrides, so adding a project is choosing its kinds and overriding what differs (decision 41). Composition is allowed throughout the design. A measure a repo does not produce is n/a, never zero, so comparisons stay honest.

Each project declares the protocols its work may use, and triage picks among them (decision 42). Small fixes stay light through a reviewer-only result reading (gA-0009). Every outcome gets design review (C3, ADR 0059).

Today `outcome` is the only order protocol, so orders open it directly and triage returns when a project declares a second order protocol, such as gardening (decision 47). A project's protocol list is checked at admission only until a second order protocol arrives and the engine refuses opens outside the list (decision 42).

See [ADR 0007](0007-a-repo-is-first-class-and-settings-resolve-by-specificity.md) for the repos inside a project.

How composed kinds merge their lists is [ADR 0044](0044-composed-project-kinds-merge-their-lists-and-a-projects-own-list-replaces.md).

## Status

Accepted
