#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

patterns=()
for word in $(printf '%s\n' gatdees 2lanosrep rotia | rev); do patterns+=(-e "$word"); done

failures=$(
  {
    git grep -nIiw "${patterns[@]}" | awk -F: '{ print $1 ":" $2 ": a personal name: use a neutral name" }'
    git grep -nIE '/(Users|home)/[A-Za-z0-9._-]+/' | awk '
      {
        file = $0; sub(/:.*/, "", file); rest = substr($0, length(file) + 2)
        line = rest; sub(/:.*/, "", line); text = substr(rest, length(line) + 2)
        while (match(text, /\/(Users|home)\/[A-Za-z0-9._-]+\//)) {
          name = substr(text, RSTART, RLENGTH); sub(/^\/(Users|home)\//, "", name); sub(/\/$/, "", name)
          if (name !~ /^\.+$/) print file ":" line ": a home path (" name "): use a neutral name"
          text = substr(text, RSTART + RLENGTH)
        }
      }'
    git grep -nIE '@[A-Za-z][A-Za-z0-9-]*\.' | awk '
      {
        file = $0; sub(/:.*/, "", file); rest = substr($0, length(file) + 2)
        line = rest; sub(/:.*/, "", line); text = substr(rest, length(line) + 2)
        while (match(text, /[A-Za-z0-9._%+-]+@[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)*\.[A-Za-z][A-Za-z]+/)) {
          address = substr(text, RSTART, RLENGTH); next_char = substr(text, RSTART + RLENGTH, 1)
          text = substr(text, RSTART + RLENGTH)
          if (next_char ~ /[A-Za-z0-9:-]/) continue
          domain = address; sub(/.*@/, "", domain)
          if (tolower(address) ~ /noreply/) continue
          if (tolower(domain) ~ /(^|\.)(example\.(com|net|org)|invalid|test|example|localhost)$/) continue
          print file ":" line ": an email address (" address "): use a neutral name"
        }
      }'
  } | sort -u
)

if [[ -n $failures ]]; then
  printf '%s\n' "$failures" >&2
  exit 1
fi
echo "personal: $(git ls-files | wc -l | tr -d ' ') tracked files name no person, account or machine"
