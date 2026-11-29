# A repo is first-class, and settings resolve by specificity

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 40, 43 and 44.

On 2026-11-27 the User (Aitor) chose to make the **repo** a first-class element, so that projects of any shape fit. A project has N repos. Each repo has its own ideal, recipes, CI and production check, all programmable. `repo` joins the fixed dimensions of measures ([ADR 0015](0015-measures-are-long-format-rows-with-fixed-dimensions-and-a-catalog.md)), and health rolls up from repo to project to area.

Work across repos is one parent outcome with one child per repo, plus a step that orders the merges. The parent reaches seen when all its children have (decision 43). A cross-repo change ships as a unit. How a child that ends at released, in a repo with no production check, counts toward the parent's seen is not decided yet.

Every setting resolves by specificity: repo, then project, then area, then guild's default (decision 44). This resolution table is one of the few pure functions tested on its own rather than through a scenario.

## Status

Accepted
