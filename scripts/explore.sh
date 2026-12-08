#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

depth=${1:?usage: bash scripts/explore.sh <depth>}

bin=$(node --input-type=module -e 'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);')
bash scripts/build-installation.sh --check

out=$(mktemp)
trap 'rm -f "$out"' EXIT

cd installation
start=$SECONDS
code=0
seat_env="$repo_root/../.telar-seat.env"
if [[ -f "$seat_env" ]]; then
    # shellcheck source=/dev/null
    . "$seat_env"
    nice -n "${TELAR_NICE:-10}" "$bin" explore --depth "$depth" > "$out" || code=$?
else
    "$bin" explore --depth "$depth" > "$out" || code=$?
fi
elapsed=$((SECONDS - start))

reports=$(jq -cR 'fromjson? | select(.format == "telar.explore.v1")' "$out")
summary=$(jq -rs --arg s "$elapsed" --arg d "$depth" '"explore depth \($d): \($s) s, \(length) scenarios, \(map(.roots) | add // 0) roots, \(map(.worlds) | add // 0) worlds, \(map(.violations | length) | add // 0) violations, \(map(select(.budgetHit)) | length) budget hits"' <<< "$reports")
printf '%s\n' "$summary"
jq -c '.scenario as $s | .violations[] | {scenario: $s} + .' <<< "$reports"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
    printf '%s\n' "$summary" >> "$GITHUB_STEP_SUMMARY"
fi
exit "$code"
