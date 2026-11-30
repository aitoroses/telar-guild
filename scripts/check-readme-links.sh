#!/usr/bin/env bash
# Every relative link in README.md must resolve to a file or directory in this repository.
set -euo pipefail
export LC_ALL=C

failed=0
while IFS= read -r target; do
    path=${target%%#*}
    [[ -z $path ]] && continue
    if [[ ! -e $path ]]; then
        printf 'README.md links %s, which does not exist. Point the link at the current file or remove it.\n' "$target" >&2
        failed=1
    fi
done < <(grep -oE '\]\([^)[:space:]]+\)' README.md | sed -E 's/^\]\((.*)\)$/\1/' | grep -vE '^[a-z][a-z0-9+.-]*:' | sort -u)
exit "$failed"
