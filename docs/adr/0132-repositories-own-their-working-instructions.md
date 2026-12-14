# Repositories own their working instructions

User, 2026-12-14. Extends [ADR 0069](0069-feedback-to-agents-is-derived-from-the-spec-and-typed-guides.md) and [ADR 0076](0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md).

A disk incident led to a Cargo procedure in every worker's guide and turn. That procedure costs context in unrelated projects and leaves contributors outside Guild without the same protection.

- Telar runs the work. The installation provisions its resources. Guild defines the role, authority, workspace limits, evidence and delivery obligations. The repository owns the commands, checks and decisions that apply to its files.
- Each worker reads the root `AGENTS.md` and applicable directory instructions at the revision it works on. Role duties come from the brief. Project instructions cannot grant authority or waive a check. A missing root allows investigation and an explicitly ordered preparation change. Land that change before product edits. Registration remains available so the team can order it.
- A gap with an unambiguous check is evidence for improvement. An essential gap or conflict stops the affected step. The worker reports the evidence through its existing role route. This is a working agreement, independent of automatic file loading. Guild neither parses Markdown nor guesses a project type.
- Prefer fixing the cause, then an executable check, then a local skill for a procedure. Keep judgment and discovery in the shortest useful instructions. Remove the text a check replaces. [Retro](0122-retro-learns-from-execution.md) and [Garden](0123-garden-tests-proposals-in-isolation.md) can investigate recurring friction under their existing approval and follow-up rules.

Before retiring a shared procedure, prove the repository's replacement covers the original failure. A new stack should require no change to a worker's role.

## Status

Accepted
