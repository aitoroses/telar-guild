# The chief of staff escalates a broken installation to the User

User, 2026-12-11.

- **Two kinds of failure.** When the cause is the work (a design, a reading, a stuck outcome), the lead and the chief of staff settle it. When the cause is the installation itself (the host, a telar or guild release, an account, a machine), the chief of staff escalates it to the User, with what failed and the evidence. Whoever the User sends restores it; the installation does not fix itself from inside.
- **Restore first, then fix.** The first act is a rollback to the last release that worked: telar with `telar upgrade <version>`, guild by pinning its previous import and running `telar update`, binary first ([ADR 0085](0085-an-outsider-reaches-a-role-with-a-word-and-telar-installs-releases.md)). A rollback is cheap and reversible, so it needs no further approval; it is recorded.
- **Manual mode when the installation cannot fix itself.** If the rollback does not restore the work, the repo is fixed outside the installation, with ordinary coding sessions under the same rules: a PR, CI, a proof and a cold review. No shortcut is allowed because the factory is down.
- **One driver per repo.** While a repo is fixed in manual mode, the chief of staff starts no outcome that touches it.
- **Every incident ends as an outcome.** When the installation runs again, the chief of staff opens an outcome for the cause, with a scenario that reproduces the failure, and records which versions run now.

## Why

When telar or guild breaks, the installation that would fix it is the thing that is broken, so the fix has to come from outside it, and the User is the one outsider every installation already has. Rolling back first keeps the team working while the cause is found, and the same review rules in manual mode keep a hurried fix from becoming the next incident. A separate seat for this was considered and left out until one is needed.

## Consequences

- [When telar or guild fails](../how-to/when-telar-or-guild-fails.md) is the procedure.

## Status

Accepted
