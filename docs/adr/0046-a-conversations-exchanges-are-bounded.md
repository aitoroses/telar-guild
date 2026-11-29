# A conversation's exchanges are bounded

2026-11-27 · build log, a design decision for the first milestone; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 9.

In telar every loop passes a bound, so every case can end. A conversation loops between talking and waiting-on-you ([ADR 0008](0008-the-user-talks-to-guild-through-conversations-with-the-chief-of-staff.md)).

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose that this loop has a bound set in the settings, 50 exchanges by default. Past it, the chief of staff, who owns the conversation, decides how it goes on.

## Status

Accepted
