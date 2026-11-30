# One home per kind of state, and nobody writes state by hand

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 77 and 78.

On 2026-11-27 the User (Aitor) chose one home for each kind of state, each with its owner and its lifetime (decision 77):

- **Repos, changed by pull request:** `telar`, `telar-guild`, `telar-guild-config`, and each product repo with its code, its `docs/ideal.md`, and the ADRs and specs its cases write.
- **An installation's home**, following the XDG base directories:
  - config: which configuration checkout, references to secrets, and the machine id;
  - data: `trail.sqlite`, the only truth, append-only, and `blobs/sha256/…`;
  - state: `workspaces/<case>/`, released with their case, and logs;
  - cache: projections, caches of external tables and of panels, deletable at any time.
- **Secrets** live in the OS keychain or a secret manager, referenced by name.

A backup is the trail plus the blobs. Replication is a plugin. There is one writer per installation, and other machines are clients of the single protocol.

**No state files** (decision 78). Nobody, person or agent, writes state by hand. What operator kept as a state file, a cursor, a decisions log or a health file are views of the trail. Drafts live in their case's workspace.

## Status

Amended

## Amended

Successor: [ADR 0062](0062-the-team-configuration-has-a-private-home.md).

The successor records the pilot configuration home.

Successor: [ADR 0076](0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md).

The successor moves workspaces out of telar's home. A workspace belongs to a seat: a worktree that guild prepares with telar/std `gitWorkspace` inside a root telar grants under `state/<inst>/`, deleted when the seat's runner ends. The case's scratch folder goes. Temporary work stays in the seat's workspace, and what must survive is named on the trail by a ref. `blobs/` goes with ADR 0036, and a backup is `share/<inst>/` (the trail and `artifacts/`).
