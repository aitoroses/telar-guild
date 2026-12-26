#!/usr/bin/env bash
# Times the operator's whole comparison of closed investigations on one synthetic trail, driven
# through the pinned telar. Route A reads each run with `telar case` and `telar query
# investigation-cost`. Route B is one `telar query closed-investigation-costs`. Both decode with jq,
# join the metadata, keep closed runs and sort alike, and their outputs must be identical.
# Usage: bash scripts/time-closed-investigation-costs.sh [runs=12] [pairs=3] [--a-only]
# --a-only times route A alone, for a base without the batch view.
set -euo pipefail
cd "$(dirname "$0")/.."
runs=${1:-12}
pairs=${2:-3}
a_only=0
[[ ${3:-} == --a-only ]] && a_only=1

prep=$(node tests/lib/prepare-closed-runs.ts "$runs")
{
    read -r scratch bin cwd home chief cache path cfg data state
    read -r -a ids
} < <(jq -r '([.scratch, .bin, .cwd, .home, .chief, .cachePath, .env.PATH, .env.XDG_CONFIG_HOME,
    .env.XDG_DATA_HOME, .env.XDG_STATE_HOME] | join(" ")), (.closed | join(" "))' <<<"$prep")
trap 'rm -rf "$scratch"' EXIT
: >"$scratch/calls"

tl() {
    echo >>"$scratch/calls"
    (cd "$cwd" && env -i PATH="$path" HOME="$home" XDG_CONFIG_HOME="$cfg" XDG_DATA_HOME="$data" \
        XDG_STATE_HOME="$state" TELAR_SEAT="acme/$chief" "$bin" "$@")
}

route_a() {
    local id case_json cost_json
    for id in "${ids[@]}"; do
        case_json=$(tl case "$id" --data --json)
        cost_json=$(tl query investigation-cost "$id" --json)
        jq -n -c --argjson c "$case_json" --argjson k "$cost_json" '
          select($c.phase == "closed" and $c.state == "closed")
          | $k.rows[0] + {run: $c.case, project: ($c.data.project // null),
              role: (if $c.protocol == "retro" then "retro" else "gardener" end),
              mode: ($c.data.mode // null),
              directed: (if $c.data.directed == null then null elif $c.data.directed then 1 else 0 end),
              proposalCount: (if ($c.data.proposals | type) == "array" then ($c.data.proposals | length) else null end)}'
    done | jq -s -S -c 'sort_by(.run) | reverse'
}

route_b() {
    tl query closed-investigation-costs --limit 0 --json | jq -S -c '.rows | sort_by(.run) | reverse'
}

# Sets ELAPSED (ms) and OUT for a route, and CALLS for the telar calls it made.
run_route() {
    local before start=$EPOCHREALTIME
    before=$(wc -l <"$scratch/calls")
    OUT=$("$1")
    ELAPSED=$(awk -v a="$start" -v b="$EPOCHREALTIME" 'BEGIN { printf "%.0f", (b - a) * 1000 }')
    CALLS=$(($(wc -l <"$scratch/calls") - before))
}

cold() {
    rm -f "$cache"
    run_route "$1"
}

stats() {
    printf '%s\n' "$@" | sort -n | awk '{ v[NR] = $1 } END { printf "median=%d range=%d..%d", v[int((NR + 1) / 2)], v[1], v[NR] }'
}

echo "set: $runs directed Gardens closed through the protocol, synthetic"
cold route_a
cold_a=$ELAPSED
out_a=$OUT
echo "A calls=$CALLS bytes=${#out_a}"
if ((a_only)); then
    echo "A cold ms=$cold_a"
    times=()
    for ((i = 0; i < pairs; i++)); do run_route route_a; times+=("$ELAPSED"); done
    echo "A warm ms=${times[*]} $(stats "${times[@]}")"
    exit 0
fi
cold route_b
cold_b=$ELAPSED
echo "B calls=$CALLS bytes=${#OUT}"
if [[ $out_a != "$OUT" ]]; then
    echo "DIFFERENT: route outputs are not identical"
    exit 1
fi
echo "cold ms: A=$cold_a B=$cold_b"
a=()
b=()
for ((i = 0; i < pairs; i++)); do
    if ((i % 2 == 0)); then order="A B"; else order="B A"; fi
    for which in $order; do
        if [[ $which == A ]]; then run_route route_a; a+=("$ELAPSED"); else run_route route_b; b+=("$ELAPSED"); fi
        [[ $OUT == "$out_a" ]] || { echo "route $which changed its output"; exit 1; }
    done
    echo "warm pair $((i + 1)) (${order// //}): A=${a[i]} B=${b[i]}"
done
echo "warm A $(stats "${a[@]}")"
echo "warm B $(stats "${b[@]}")"
worst_b=$(printf '%s\n' "${b[@]}" | sort -n | tail -1)
best_a=$(printf '%s\n' "${a[@]}" | sort -n | head -1)
echo "worst B ($worst_b) < best A ($best_a): $((worst_b < best_a ? 1 : 0)) (1 = yes). Identical outputs. No extrapolation beyond $runs runs."
((worst_b < best_a)) || exit 1
