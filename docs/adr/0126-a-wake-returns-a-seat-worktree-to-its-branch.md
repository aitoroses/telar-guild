# A wake returns a seat worktree to its branch

2026-12-13 · outcome c-000529 · Refs [telar#544](https://github.com/aitoroses/telar/issues/544).

A builder that ran `git checkout -b <branch>` in its seat worktree left the worktree off its seat branch `seat/<installation>/<seat>`. Every later wake, a fresh `bb` spawn or an ACP turn start, refused the seat with `WORKSPACE_FOREIGN_BRANCH`, and the seat stayed unwakeable until someone repaired the worktree by hand with `git branch -f` and `git checkout`.

- **The wake returns the worktree when that is safe.** `prepareSeatEnvironment`, which both runtimes call, finds the seat worktree on another branch. When the seat branch exists, is checked out in no other worktree and is an ancestor of the branch checked out, it fast-forwards the seat branch to that commit with a compare-and-swap `git update-ref <seat> <new> <old>`, then renames the worktree's HEAD with `git symbolic-ref HEAD <seat>`. HEAD keeps its commit, so the index, uncommitted edits and untracked files stay as they were.
- **The seat's stack branches are its own.** A worktree on `seat/<installation>/<seat>-<part>`, a part of a stacked split, is kept as is, like one on the seat branch or detached. The hyphen keeps seat `s-000007` from claiming `s-0000070`.
- **Every other case fails closed with a repair that works for its reason.** It throws `WORKSPACE_FOREIGN_BRANCH` naming the worktree and both branches, and changes nothing. A git failure during the return is `RUNNER_ERROR`.
  - A missing seat branch: restore it with `git fetch origin <seat>:<seat>` if it was pushed, else recreate it with `git branch <seat> <other>`. The next wake returns the worktree or, when the restored branch has diverged from the other, refuses with the diverged repair.
  - A seat branch checked out in another worktree: commit that worktree's work, then run `git switch --detach` there. The next wake returns the worktree.
  - Diverged history: commit or stash, `git switch <seat>`, bring the commits over with `git merge` or `git cherry-pick`, then push the seat branch.
- **The ref moves before HEAD.** If `symbolic-ref` fails after `update-ref`, the seat branch already sits on the checked-out commit, so the next wake's ancestry check passes and the return completes.
- **The agent is told.** The returned wake's preface names both branches and says to commit only on the seat branch. The worktree preface and the guild skill's builder section say the same.

## Why

git has no hook that can refuse a checkout: `post-checkout` runs after the switch, and an agent can move HEAD with many commands. The wake is the one seam the runner owns. Renaming HEAD at the same commit does what the manual repair did without running `checkout` on a dirty tree.

## Consequences

- The runner's process grants gain `git merge-base --is-ancestor` and `git symbolic-ref HEAD`. The agent's shell gains nothing.
- The branch the agent created stays, local and remote: nothing is deleted, pushed or fetched.
- A worktree on its seat branch, on a stack branch or detached costs no new git call.
- A continuing `bb` wake that tells a live thread without a fresh spawn runs no return, as it ran no guard before.

## Status

Accepted
