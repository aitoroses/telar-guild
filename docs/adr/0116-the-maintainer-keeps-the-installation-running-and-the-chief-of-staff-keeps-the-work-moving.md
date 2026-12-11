# The maintainer keeps the installation running and the chief of staff keeps the work moving

User, 2026-12-11. Extends [ADR 0085](0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md), which made the maintainer a manual role outside the installation.

- **Two owners, one boundary.** The chief of staff answers for the work moving: outcomes, priorities, open specs. The maintainer answers for the installation running: the host, the telar and guild versions it runs, and the accounts and machines it uses. Neither fixes what the other owns.
- **Escalation.** A stuck seat goes to its lead, the lead to the chief of staff. When the cause is the work, the chief of staff settles it. When the cause is telar or guild itself, the chief of staff tells the maintainer on the trail, with what failed and the evidence.
- **Restore first, then fix.** The maintainer first rolls back to the last release that worked: telar with `telar upgrade <version>`, guild by pinning its previous import and running `telar update` (binary first, as ADR 0085 orders). A rollback is cheap and reversible, so the maintainer does it without asking and records it.
- **Manual mode when the installation cannot fix itself.** If the rollback does not restore the work, the maintainer fixes the repo outside the installation, with ordinary coding sessions under the same rules: a PR, CI, a verifier's proof and a cold review. No shortcut is allowed because the factory is down.
- **One driver per repo.** While the maintainer works a repo in manual mode, the chief of staff starts no outcome that touches it. Each tells the other what it starts and ends, on the trail.
- **Every incident ends as an outcome.** When the installation runs again, the chief of staff opens an outcome for the cause, with a scenario that reproduces the failure, and records which version runs now.
- **The User hears only what needs the User.** A rollback does not notify the User. Manual mode does, in one line: what is broken and what the maintainer is doing. Money, credentials, messages to people and what cannot be undone stay with the User.

## Why

When telar or guild breaks, the installation that would fix it is the thing that is broken. Without an owner outside it, a failure either waits for the User to notice or gets fixed by whoever is nearest, with no record and no coordination with the work in flight. Rolling back first keeps the team working while the cause is found, and the same review rules in manual mode keep a hurried fix from becoming the next incident.

## Consequences

- [When telar or guild fails](../how-to/when-telar-or-guild-fails.md) is the procedure.
- A team's configuration names who sits in the maintainer seat; this repository names no person or machine.
- An installation with no maintainer seated has no one to restore it: `telar check` should warn about it (not built yet).

## Status

Accepted
