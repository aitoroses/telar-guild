# guild releases through telar's shared release workflow

2026-12-07 · outcome c-000497 (design f-018552, accepted by the lead with binding additions in f-018572, on the User's decision f-018443); [telar ADR 0064](https://github.com/aitoroses/telar/blob/main/docs/adr/0064-one-reusable-release-workflow-merges-release-and-workflow-prs-with-github-token.md). Amends [ADR 0092](0092-guild-opens-a-pin-bump-pr-for-each-telar-release.md).

guild's release PR #104 and pin PR #106 had no checks until a person closed and reopened them, and guild's `release.yml` ran its own release-please job with no merge. telar's release workflow had already drifted from it. The User decided that `GITHUB_TOKEN` is the only credential and that both repos release through one shared workflow. guild now follows telar ADR 0064:

- **`release.yml` calls telar's `release-pr.yml`** at the commit of the pinned telar tag, as its job `release`, and has no release-please job of its own. It runs on push to main, every 10 minutes and on dispatch, in the group `release-${{ github.ref }}`. The shared workflow merges the release PR once `ci.yml` passed on main's unchanged head and dispatches the cut on the merge commit. guild's build, publish and verify jobs run in that cut run.
- **The pin-bump PR merges itself.** `telar-pin.yml` opens it on `auto/telar-pin/<tag>` and dispatches `ci.yml` on that branch. The shared workflow merges it with `--match-head-commit` once that run is green, then dispatches `ci.yml` on main. This replaces ADR 0092's "a pin-bump PR is never merged automatically".
- **One pin moves both.** `scripts/bump-telar-pin.sh` also moves `release.yml`'s `uses:` commit to the new tag's commit, so guild's release job and its pinned telar never disagree.
- **`just lint` holds the rule** by running the pinned telar's `scripts/ci-lint.sh` on guild's workflows. It refuses release-please outside the shared workflow, any credential but `GITHUB_TOKEN`, and a workflow PR without an `auto/` branch or a `ci.yml` dispatch.

## Why

One definition serves both repos, so a fix to the release path lands once and reaches guild with the next pin. A workflow can only reach another repo's file through `uses:`, and the pin already names the telar commit guild trusts, so the call uses that commit.

## Status

Amended

## Checking a Guild release

**Implementation gap observed on 2026-12-23.** The December 13 amendment below
requires green CI on the release PR head. Guild releases v0.75.42 through
v0.75.47 merged without that evidence. A successful publication alone
cannot establish that the PR passed CI.

Check three commits separately. For example, [PR #573](https://github.com/aitoroses/telar-guild/pull/573)
has the following evidence.

| Commit           | What to check                                                   | Result for v0.75.47                                                                                                            |
| ---------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Parent on `main` | `ci.yml` succeeded before merge                                 | [Passed](https://github.com/aitoroses/telar-guild/actions/runs/51303021650)                                                    |
| Release PR head  | A successful `ci.yml` run on this exact revision                | [Failed run with zero jobs](https://github.com/aitoroses/telar-guild/actions/runs/51303326620). No successful run on this head |
| Merge commit     | The dispatched release built, published and verified the assets | [Passed](https://github.com/aitoroses/telar-guild/actions/runs/51303358773)                                                    |

Use `gh pr view PR --json baseRefOid,headRefOid,mergeCommit` and
`gh run list --commit SHA --json workflowName,event,conclusion,databaseId`.
Inspect the jobs with `gh run view RUN --json jobs`. A run with zero jobs
provides no test result. Open the run summary to find out why. For these six
PRs, GitHub reported that all 18 runs expired while awaiting approval.
Check the release run on the merge commit before
deciding whether publication failed. Keep any missing PR check visible.

The [Guild caller](../../.github/workflows/release.yml) omits `major_compat_sha`.
The [shared workflow at the observed revision](https://github.com/aitoroses/telar/blob/57bd32acb4c6761640f0fbc24fbc860a791d6cc1/.github/workflows/release-pr.yml)
defaults it to `unchecked`, which skips the release PR CI gate. The merge
still checks the title and matches the current PR head. The
[routing check](../../scripts/check-release-merge.sh) verifies which events
start jobs. It cannot establish that the shared workflow waits for PR CI.
In the separately pinned Telar checkout, [test M5](https://github.com/aitoroses/telar/blob/124cbc46014a5b5eee1dbf3d6405f41c1bcb14c6/scripts/release-cut-test.sh#L445-L451)
explicitly expects a direct merge for the default input. See
[ADR 0140](0140-report-slow-checks-on-the-command-that-runs-them.md)
for how Guild runs that suite.

## Amended

Successor: [ADR 0140](0140-report-slow-checks-on-the-command-that-runs-them.md)

Successor: [ADR 0111](0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md)

Pin-bump and release PRs report Commit Status `pr-title` so they satisfy the required PR-title check on `main`.

---

2026-12-10 · Relaxes "one pin moves both": `scripts/bump-telar-pin.sh` now updates only `telar-pin.json` and package.json, never files under `.github/workflows`. The script exits 1 if any workflow file would be modified after it runs. The shared workflow SHA in `release.yml` now advances only by manual PR, since `release-pr.yml` is byte-identical at v6.4.0, v6.9.0 and main (sha256 `2c43706d3ad00f04ca715e6a85417d9ad9c46202fcfe72a78319e2c412203812`), and GITHUB_TOKEN cannot push workflow changes without the `workflows` permission, which ADR 0064 forbids.

---

2026-12-13 · outcome c-000643, Refs [telar#544](https://github.com/aitoroses/telar/issues/544). The release PR merges when its CI completes. A green release PR waited for a 10-minute tick, and that tick merged only once main's head had stayed unchanged long enough, so on busy days release PRs went unmerged for hours. The old merge step also skipped without merging and still reported success. From the pin of telar v6.41.1 ([telar#672](https://github.com/aitoroses/telar/pull/672)) onward:

- **`release.yml` also runs on `workflow_run`** for a completed `ci.yml` run on the release PR branch `release-please--branches--main--components--telar-guild`. Its `release` job runs only when that run comes from this repository, and `build`, `publish` and `verify` skip it. Nothing checks out the triggering head. The shared job reads the GitHub API only.
- **The shared workflow merges by exact head.** It merges the release PR with `--match-head-commit` only when `ci.yml` passed on the PR's current head and main's head is green. A head that moved waits for the next completion. A red head is refused, and its own `workflow_run` run fails. Every path writes `merged`, `waiting` or `refused` and its reason to the step summary and the job outputs.
- **The tick stays as the fallback.** GitHub keeps one pending run per concurrency group, so a tick can replace a queued `workflow_run` run. Every tick applies the same rule, which recovers a lost event.
- **`just lint` proves it.** It runs the pinned telar's `scripts/release-cut-test.sh`, which covers merged, waiting and refused heads. `scripts/check-release-merge.sh` checks guild's routing, which `ci-lint.sh` does not cover. The pinned checkout now also fetches telar's `.github/workflows/`, which that test reads.
