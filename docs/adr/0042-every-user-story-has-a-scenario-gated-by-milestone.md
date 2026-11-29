# Every user story has a scenario, gated by milestone

2026-11-27 · build log, a design decision for the first milestone; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 81.

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose how "every story has a scenario" is enforced while guild is built in milestones. All 64 user stories of the spec are listed, each with its milestone. CI fails when a story of a milestone already reached has no scenario, and prints the coverage as N/64.

The alternative, failing on any uncovered story from the start, would block the first milestone on stories that belong to later ones. Not checking until the end would let stories slip.

## Status

Accepted
