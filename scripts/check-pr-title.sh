#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

if (( $# > 0 )); then
  title=$1
else
  title=${PR_TITLE:-}
fi

pattern='^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9][a-z0-9._,/-]*\))?!?: (.+)$'

if [[ $title =~ $pattern ]]; then
  subject=${BASH_REMATCH[3]}
  if [[ ! $subject =~ [[:cntrl:]] ]] && [[ $subject =~ [^[:space:]] ]]; then
    printf 'pr-title: valid conventional commit title: %s\n' "$title"
    exit 0
  fi
fi

display=${title:-<empty>}
cat >&2 <<EOF
pr-title: rejected PR title: $display
PR titles must follow Conventional Commits 1.0.0: <type>[optional scope][!]: <description>
Allowed types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
Examples:
  feat(protocols): add standing step support
  fix!: drop deprecated field
  chore(main): release 0.40.0
EOF
exit 1
