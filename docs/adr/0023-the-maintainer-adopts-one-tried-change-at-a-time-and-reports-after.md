# The maintainer adopts one tried change at a time, and reports after

2026-11-27 · the User's design record, decisions 37 and 38.

On 2026-11-27 the User chose that **the maintainer's authority is a class** (decision 37). The maintainer adopts quality, cost and convergence changes alone and tells the User afterwards, in a conversation. The four reserved classes (money, credentials, messages to people, and what cannot be undone) still go up to the User. Improvement does not wait on the User.

**The round** (decision 38) runs fully every week, and as a small round when an alert fires. Its steps:

1. measure;
2. listen;
3. diagnose;
4. propose one change, as a candidate version of guild's spec;
5. try it by replaying the window's real cases;
6. adopt or reject it;
7. prune one thing.

There is one change at a time per area. The next round checks the change's effect, and reverts it if things got worse.

Trying, comparing, adopting and reverting a version are telar's mechanisms ([telar ADR 0008](https://github.com/aitoroses/telar/blob/main/docs/adr/0008-a-version-is-a-content-hash-and-open-cases-end-on-theirs.md)).

## Superseded

Successor: [ADR 0122](0122-retro-learns-from-execution.md)

## Status

Superseded
