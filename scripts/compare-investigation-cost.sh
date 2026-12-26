#!/usr/bin/env bash
# Compares investigation-cost on origin/main with this checkout on one priced synthetic trail
# (12 closed runs, 4000 shared turns): decoded fields per run must be identical, then alternating
# warm timings of the 12 single-run reads, each process repeating them REPS times so the node
# start-up is a small shared constant.
# Usage: bash scripts/compare-investigation-cost.sh [sharedTurns=4000] [pairs=5] [reps=20]
set -euo pipefail
cd "$(dirname "$0")/.."
shared=${1:-4000}
pairs=${2:-5}
reps=${3:-20}
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
tool=tests/lib/compare-investigation-cost.ts

node $tool build "$dir" "$shared"
report=$(node $tool parity "$dir")
echo "trail: 12 closed runs, $shared shared turns, priced"
jq -r '"runs compared: \(.runs), priced: \(.priced), batch rows: \(.batchRows), differences: \(.differences | length)\nEXPLAIN QUERY PLAN lines: base \(.planLines.base) head \(.planLines.head)"' <<<"$report"
[[ $(jq '.differences | length' <<<"$report") == 0 ]] || { jq -r '.differences[]' <<<"$report"; exit 1; }

elapsed() {
    local start=$EPOCHREALTIME
    node $tool read "$dir" "$1" "$reps"
    awk -v a="$start" -v b="$EPOCHREALTIME" 'BEGIN { printf "%.0f", (b - a) * 1000 }'
}
stats() {
    printf '%s\n' "$@" | sort -n | awk '{ v[NR] = $1 } END { printf "median=%d range=%d..%d", v[int((NR + 1) / 2)], v[1], v[NR] }'
}
elapsed base >/dev/null
elapsed head >/dev/null
base=()
head=()
for ((i = 0; i < pairs; i++)); do
    if ((i % 2 == 0)); then order="base head"; else order="head base"; fi
    for which in $order; do
        t=$(elapsed "$which")
        if [[ $which == base ]]; then base+=("$t"); else head+=("$t"); fi
    done
    echo "pair $((i + 1)) (${order// //}): base=${base[i]} ms head=${head[i]} ms for $reps x 12 single-run reads"
done
echo "base $(stats "${base[@]}")"
echo "head $(stats "${head[@]}")"
med_base=$(printf '%s\n' "${base[@]}" | sort -n | awk '{ v[NR] = $1 } END { print v[int((NR + 1) / 2)] }')
med_head=$(printf '%s\n' "${head[@]}" | sort -n | awk '{ v[NR] = $1 } END { print v[int((NR + 1) / 2)] }')
ok=$(awk -v h="$med_head" -v b="$med_base" 'BEGIN { print (h <= b * 1.05) ? 1 : 0 }')
echo "head median within 5% of the base median: $ok (1 = yes)"
((ok)) || exit 1
