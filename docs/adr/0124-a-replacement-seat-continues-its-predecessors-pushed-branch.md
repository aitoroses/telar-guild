# A replacement seat continues its predecessor's pushed branch

2026-12-12 · outcome c-000379.

A builder seat replaced in the middle of an outcome (a role moved between runners or runtimes, or any reseat) used to get a fresh worktree on its own branch `seat/<installation>/<seat>`, started from the repo's default branch. To keep the work going it checked out its predecessor's branch in that worktree, and the next wake refused it with `WORKSPACE_FOREIGN_BRANCH`.

- **A case-bound seat starts from its predecessor's pushed branch.** When the runner prepares a worktree the seat does not have yet, it reads the closed seats with the same role and the same case binding, newest first, and takes the first whose branch `seat/<installation>/<pred>` `git ls-remote --heads` finds on the repo's remote. That branch is the `base` it passes to `gitWorkspace.prepare`. With none, the base stays the repo's `defaultBranch`. A lookup that fails, rather than finding no branch, fails the wake before any worktree exists, so the next wake looks again instead of settling on an older base for good. Walking the chain covers a predecessor that never pushed when an earlier one did.
- **The seat keeps one branch of its own.** It never adopts the predecessor's branch name, so the foreign-branch guard, `end`'s branch deletion and withdraw's per-seat pull request lookup stay correct with no change. Two seats owning one branch would let `end` delete it under the next seat.
- **The new seat supersedes the open pull request with a link.** A GitHub pull request cannot change its head branch. On the wake that prepared the continued worktree, the preface names the predecessor branch per repo and tells the seat to push its own branch, open the pull request from it, and close the predecessor's open pull request with a comment linking the new one. The builder already owns pull requests, so the runner makes no GitHub write.
- **A seat that already has its worktree is untouched:** no `ls-remote`, no fetch, no change to its branch. Project-bound, ancestor-bound and home seats behave as before.

## Why

telar's `gitWorkspace.prepare` already fetches every remote branch and accepts any of them as `base`, so the fix needs no telar seam. Moving the pull request from the runner would add a GitHub grant and a failure path to every wake for a rare event.

## Consequences

- The runner's process grant gains `git ls-remote`.
- Unpushed predecessor commits are not carried over: since telar 6.26.0 `end` deletes the local seat branch, so only the remote copy exists.
- Lead, area and chief-of-staff seats are not case-bound and keep starting from the default branch.

## Status

Accepted
