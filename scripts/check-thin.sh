#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

baseline=scripts/thin-baseline.txt
read -r import_ceiling spawn_ceiling < "$baseline"
allowed_files=$(sed '1d' "$baseline" | sort -u)

scan() {
    local result=0
    git -c core.fsmonitor=false grep --untracked --exclude-standard -E "$@" -- 'modules/*/lib/*' 'scripts/*' || result=$?
    [[ $result -le 1 ]]
}

node_import="(from|import)[[:space:]]+[\"']node:"
runtime_files=$(scan -l "${node_import}(fs|child_process|sqlite|readline|os|net|http|worker_threads)" | sort)
imports=$(scan -h "$node_import" | awk 'END { print NR }')
spawns=$(scan -h 'spawn[S]ync|execFile[S]ync|spawn[(]' | awk 'END { print NR }')

failed=0
reject() {
    printf 'thin: %s\n' "$1" >&2
    failed=1
}

compare_count() {
    local label=$1 actual=$2 ceiling=$3
    if (( actual > ceiling )); then
        reject "$label grew to $actual (ceiling $ceiling). Remove the new runtime use."
    elif (( actual < ceiling )); then
        reject "$label dropped to $actual. Lower the ceiling in $baseline in this PR."
    fi
}

new_files=$(comm -13 <(printf '%s\n' "$allowed_files") <(printf '%s\n' "$runtime_files"))
removed_files=$(comm -23 <(printf '%s\n' "$allowed_files") <(printf '%s\n' "$runtime_files"))
if [[ -n $new_files ]]; then
    reject "New files import Node runtime modules:"$'\n'"$new_files"
fi
if [[ -n $removed_files ]]; then
    reject "Remove these files from $baseline in this PR:"$'\n'"$removed_files"
fi
compare_count "Node imports" "$imports" "$import_ceiling"
compare_count "Spawn matches" "$spawns" "$spawn_ceiling"

if [[ -n ${THIN_BASE:-} ]]; then
    base=$(git rev-parse --verify "${THIN_BASE}^{commit}")
    if git cat-file -e "$base:$baseline" 2>/dev/null; then
        previous=$(git show "$base:$baseline")
        read -r previous_imports previous_spawns <<< "$previous"
        previous_files=$(sed '1d' <<< "$previous" | sort -u)
        additions=$(comm -13 <(printf '%s\n' "$previous_files") <(printf '%s\n' "$allowed_files"))
        if [[ -n $additions ]] || (( import_ceiling > previous_imports || spawn_ceiling > previous_spawns )); then
            reject "$baseline may only shrink compared with the PR base."
        fi
    fi
fi

count_lines() {
    local file total=0
    while IFS= read -r file; do
        [[ -f $file ]] && total=$((total + $(awk 'END { print NR }' "$file")))
    done < <(git -c core.fsmonitor=false ls-files --cached --others --exclude-standard -- "$@")
    echo "$total"
}

compiler=$(count_lines 'modules/protocols/lib/'{builder,compile,judgment,judgment-installation,judgment-types,lower-schema,policy,question,schema-validate,score,types}.ts modules/messages/lib/brief-legacy.ts)
scenario_kit=$(count_lines 'modules/scenarios/lib/'{builder,templates,types,pilot-pack,trail-runner,telar-bin,packs}.ts 'scripts/'{run-suite,run-scenarios,guild-config-plugin}.ts)
stand_in_host=$(count_lines scripts/pilot-host.ts scripts/pilot pilot)
for part in "compiler $compiler" "scenario kit $scenario_kit" "stand-in host $stand_in_host"; do
    lines=${part##* }
    if (( lines > 0 )); then
        reject "${part% *} grew to $lines lines (S3 holds it at 0). telar owns it."
    fi
done

(( failed == 0 )) || exit 1
printf 'thin: %s Node imports, %s spawn matches, and no allowlist drift\n' "$imports" "$spawns"
printf 'thin: compiler %s, scenario kit %s, stand-in host %s lines\n' "$compiler" "$scenario_kit" "$stand_in_host"
