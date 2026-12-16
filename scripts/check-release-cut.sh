#!/usr/bin/env bash
set -euo pipefail

src=$1
suite="$src/scripts/release-cut-test.sh"
if [[ -n ${CI:-} || -n ${GITHUB_ACTIONS:-} ]]; then
  exec bash "$suite"
fi

# The suite exercises the pinned release implementation with a fake gh.
# Guild's own workflow checks still run on every lint.
key=$({
  git hash-object "$0" "$suite" telar-pin.json "$src"/.github/workflows/{ci,release,release-pr}.yml
  printf '%s\n' "$BASH_VERSION" "$OSTYPE"
  yq --version
  jq --version
  node --version
  git --version
} | git hash-object --stdin)
cache=node_modules/.cache
stamp="$cache/release-cut.passed"
if [[ -f $stamp && $(<"$stamp") == "$key" ]]; then
  echo "release cut: reused passing proof for unchanged inputs ($key)"
  exit 0
fi
bash "$suite"
mkdir -p "$cache"
tmp=$(mktemp "$cache/release-cut.XXXXXX")
trap 'rm -f "$tmp"' EXIT
printf '%s\n' "$key" >"$tmp"
mv -f "$tmp" "$stamp"
