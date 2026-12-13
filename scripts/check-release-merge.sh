#!/usr/bin/env bash
# Checks guild's routing of ci.yml completions into telar's shared release workflow, which ci-lint.sh does not check.
# Called by `just lint`, next to the pinned telar's release-cut-test.sh, which proves the shared merge step itself.
# Usage: check-release-merge.sh [release-workflow-path]
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

wf="${1:-.github/workflows/release.yml}"
branch=release-please--branches--main--components--telar-guild

failed=0
expect() {
    local got
    got="$(yq -r "$1" "$wf")"
    if [ "$got" != "$2" ]; then
        echo "$wf: $3 (got: $got)" >&2
        failed=1
    fi
}

expect '.on.workflow_run.branches // [] | join(",")' "$branch" \
    "on.workflow_run must start a run only for ci.yml completions on the release PR branch $branch"
expect ".jobs.release.if // \"\" | test(\"github.event_name == 'workflow_run' && github.event.workflow_run.head_repository.full_name == github.repository\")" true \
    "jobs.release must run on a workflow_run from this repository"
expect ".jobs.build.if // \"\" | test(\"github.event_name != 'workflow_run'\")" true \
    "jobs.build must skip workflow_run, which cuts no release"

if [ "$failed" -ne 0 ]; then
    exit 1
fi

echo "check-release-merge: release.yml routes ci.yml completions on $branch to the shared release job only"
