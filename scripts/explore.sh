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

phases=false
if [[ $suite == installation && -z ${CI:-} && -z ${GITHUB_ACTIONS:-} ]]; then phases=true; fi
phase() {
    if [[ $phases == true ]]; then printf 'installation %s: %s s\n' "$1" "$((SECONDS - $2))" >&2; fi
    return "$3"
}

start=$SECONDS
code=0
bin=$(bash scripts/build-installation.sh --checked-bin) || code=$?
phase preparation "$start" "$code"

cd installation
if [[ $suite != explore ]]; then
    start=$SECONDS
    code=0
    "$bin" test || code=$?
    phase scenarios "$start" "$code"
    if [[ $suite == scenarios ]]; then exit 0; fi
fi

out=$(mktemp)
trap 'rm -f "$out"' EXIT

start=$SECONDS
code=0
"$bin" explore --depth "$depth" > "$out" || code=$?
elapsed=$((SECONDS - start))

reports=$(jq -cR 'fromjson? | select(.format == "telar.explore.v1")' "$out")
summary=$(jq -rs --arg s "$elapsed" --arg d "$depth" '"explore depth \($d): \($s) s, \(length) scenarios, \(map(.roots) | add // 0) roots, \(map(.worlds) | add // 0) worlds, \(map(.violations | length) | add // 0) violations, \(map(select(.budgetHit)) | length) budget hits"' <<< "$reports")
printf '%s\n' "$summary"
jq -c '.scenario as $s | .violations[] | {scenario: $s} + .' <<< "$reports"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
    printf '%s\n' "$summary" >> "$GITHUB_STEP_SUMMARY"
fi
exit "$code"
