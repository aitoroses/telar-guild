#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
OUT="docs/reference/runners.md"

if [ "${1:-}" = "--check" ]; then
  tmp=$(mktemp)
  trap 'rm -f "$tmp"' EXIT
  node scripts/build-runners-doc.ts >"$tmp"
  if ! cmp -s "$OUT" "$tmp"; then
    echo "docs/reference/runners.md is out of date; run: bash scripts/build-runners-doc.sh" >&2
    diff -u "$OUT" "$tmp" >&2 || true
    exit 1
  fi
  exit 0
fi

node scripts/build-runners-doc.ts >"$OUT"
