#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

depth=${1:?usage: bash scripts/explore.sh <depth> [explore|scenarios|installation]}
suite=${2:-explore}
case "$suite" in
  scenarios|explore|installation) ;;
  *) echo "unknown installation suite: $suite" >&2; exit 2 ;;
esac

bin=$(bash scripts/build-installation.sh --checked-bin)

cd installation
if [[ $suite != explore ]]; then
    "$bin" test
    if [[ $suite == scenarios ]]; then exit 0; fi
fi

tmp=$(mktemp -d)
inventory_pid=
trap '[[ -z $inventory_pid ]] || kill "$inventory_pid" 2>/dev/null || true; rm -rf "$tmp"' EXIT

node "$repo_root/scripts/explore-check.ts" inventory > "$tmp/inventory" &
inventory_pid=$!

start=$SECONDS
code=0
"$bin" explore --depth "$depth" > "$tmp/out" || code=$?
elapsed=$((SECONDS - start))

inventory_code=0
wait "$inventory_pid" || inventory_code=$?
inventory_pid=

report=0
cat "$tmp/inventory" "$tmp/out" | node "$repo_root/scripts/explore-check.ts" summary "$depth" "$elapsed" "$code" "$inventory_code" > "$tmp/report" || report=$?
cat "$tmp/report"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]] && summary=$(grep -m1 '^explore depth ' "$tmp/report"); then
    printf '%s\n' "$summary" >> "$GITHUB_STEP_SUMMARY" || {
        echo "explore: could not write the job summary" >&2
        (( report != 0 )) || report=1
    }
fi
exit "$report"
