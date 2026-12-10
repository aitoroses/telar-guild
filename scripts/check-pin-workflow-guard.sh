#!/usr/bin/env bash
# Ensures the pin script and telar-pin workflow never write under .github/workflows.
# Called by `just lint`. Exits 1 if the guard is violated.
# Usage: check-pin-workflow-guard.sh [bump-script-path] [workflow-path]
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

bump_script="${1:-scripts/bump-telar-pin.sh}"
workflow_file="${2:-.github/workflows/telar-pin.yml}"

failed=0
fail() {
  echo "$1: $2" >&2
  failed=1
}

# Check bump-telar-pin.sh for .github/workflows writes
# Allow: comments, git status checks, error messages, and signer variable (read-only attestation path)
if [ -f "$bump_script" ] && grep -n '\.github/workflows' "$bump_script" | \
   grep -v '^[0-9]*:[[:space:]]*#' | \
   grep -Ev '(git status|porcelain|error:|signer=)' | \
   grep -E '(sed|cp|mv|>|>>|\||tee).*\.github/workflows'; then
  fail "$bump_script" "references .github/workflows in a write position (sed, cp, mv, etc.); the pin script must not modify workflow files"
fi

# Check telar-pin.yml for .github/workflows writes in git operations
# Allow: paths trigger, comments, git status checks, and grep reads (drift notice)
if [ -f "$workflow_file" ] && grep -n '\.github/workflows' "$workflow_file" | \
   grep -v '^[[:space:]]*#' | \
   grep -Ev '(paths:|# |git status|grep -oE)'; then
  fail "$workflow_file" "references .github/workflows in a git operation; the workflow must not commit or push workflow changes"
fi

if [ "$failed" -ne 0 ]; then
  exit 1
fi

echo "check-pin-workflow-guard: bump-telar-pin.sh and telar-pin.yml do not write under .github/workflows"
