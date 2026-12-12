# Garden tests proposals in isolation

Supersedes ADR 0013. Refs #206.

## Decision

Garden investigates one repository in one project. Its case-scoped gardener can explore a disposable copy, record evidence and offer proposals using the same contracts as Retro. A mode selects the question under investigation. Challenge always needs an explicit objective and runs only on demand. A project need not have an ideal document or use particular development tools.

A repository worktree alone shares too much authority. The analysis host must deny publication, production access, writes to the original and credential inheritance. When a runtime cannot enforce these boundaries, automated seating is refused. A manual operator provides a disposable isolated host and destroys its workspace at the end of the run.

## Consequences

The chief owns triage. Neither gardener nor retro can publish or extend its powers. The next investigation reads past decisions before recommending work. Rejected or unsuccessful experiments need changed evidence or a new direction before reconsideration.

This amends ADR 0050. A repository may omit `idealPath`. Existing paths are preserved. Neither investigation uses them to infer the desired design.

## Status

Accepted
