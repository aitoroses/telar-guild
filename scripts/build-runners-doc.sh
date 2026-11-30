#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

if [[ ${1:-} == "--check" ]]; then
    node scripts/build-runners-doc.ts > "$tmp_dir/runners.md"
    if ! cmp -s "$tmp_dir/runners.md" docs/reference/runners.md; then
        printf 'docs/reference/runners.md is stale; rebuild with: bash scripts/build-runners-doc.sh\n' >&2
        exit 1
    fi
    exit 0
fi

if (( $# > 0 )); then
    printf 'usage: bash scripts/build-runners-doc.sh [--check]\n' >&2
    exit 2
fi

node scripts/build-runners-doc.ts > docs/reference/runners.md
