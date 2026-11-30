#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

if [[ ${1:-} == "--check" ]]; then
    node scripts/build-config-doc.ts > "$tmp_dir/config.md"
    if ! cmp -s "$tmp_dir/config.md" "docs/reference/config.md"; then
        printf 'docs/reference/config.md is stale; rebuild with: bash scripts/build-config-doc.sh\n' >&2
        exit 1
    fi
    exit 0
fi

if (( $# > 0 )); then
    printf 'usage: bash scripts/build-config-doc.sh [--check]\n' >&2
    exit 2
fi

mkdir -p docs/reference
node scripts/build-config-doc.ts > docs/reference/config.md
