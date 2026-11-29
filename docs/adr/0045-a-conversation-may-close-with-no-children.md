# A conversation may close with no children

2026-11-27 · build log, a design decision for the first milestone; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 9.

A conversation cannot close while it has open children ([ADR 0008](0008-the-user-talks-to-guild-through-conversations-with-the-chief-of-staff.md)). Read as "its children have ended", that need would also block a conversation that never opened any, such as a pure discussion.

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose that the need on a case's children takes an explicit `allowEmpty`, and that a conversation's closing allows zero children. Every children need states `allowEmpty` explicitly.

## Status

Accepted
