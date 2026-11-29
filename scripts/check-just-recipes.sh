#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

baseline=scripts/just-recipes-baseline.txt
justfile=${JUSTFILE:-justfile}

allowed=$(sort -u "$baseline")
actual=$(just --justfile "$justfile" --dump --dump-format json | jq -r '.recipes | keys[]' | sort -u)

failed=0
reject() {
    printf 'just-recipes: %s\n' "$1" >&2
    failed=1
}

extra=$(comm -13 <(printf '%s\n' "$allowed") <(printf '%s\n' "$actual"))
removed=$(comm -23 <(printf '%s\n' "$allowed") <(printf '%s\n' "$actual"))

if [[ -n $extra ]]; then
    reject "Extra just recipes not in $baseline (add a step to an existing recipe instead):"$'\n'"$extra"
fi
if [[ -n $removed ]]; then
    reject "Remove retired recipes from $baseline in this PR:"$'\n'"$removed"
fi

if [[ -n ${THIN_BASE:-} ]]; then
    base=$(git rev-parse --verify "${THIN_BASE}^{commit}")
    if git cat-file -e "$base:$baseline" 2>/dev/null; then
        previous=$(git show "$base:$baseline" | sort -u)
        additions=$(comm -13 <(printf '%s\n' "$previous") <(printf '%s\n' "$allowed"))
        if [[ -n $additions ]]; then
            reject "$baseline may only shrink compared with the PR base:"$'\n'"$additions"
        fi
    fi
fi

(( failed == 0 )) || exit 1
count=$(printf '%s\n' "$actual" | awk 'END { print NR }')
printf 'just-recipes: %s recipes, matches %s\n' "$count" "$baseline"
