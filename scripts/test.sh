#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

all=0
plan_only=0
for arg in "$@"; do
  case "$arg" in
    --all) all=1 ;;
    --plan) plan_only=1 ;;
    *)
      echo "usage: just test [--all] [--plan]" >&2
      exit 2
      ;;
  esac
done

changed_files() {
  if [ -n "${GUILD_TEST_CHANGED+set}" ]; then
    printf '%s\n' "$GUILD_TEST_CHANGED"
    return
  fi
  local main="${GUILD_MAIN:-origin/main}" base
  if ! base="$(git merge-base HEAD "$main" 2>/dev/null)"; then
    echo "test: no merge base with $main; running everything" >&2
    echo "."
    return
  fi
  { git -c core.fsmonitor=false diff --name-only "$base"; git -c core.fsmonitor=false ls-files --others --exclude-standard; } | LC_ALL=C sort -u
}

plan() {
  local files="$1"
  if [ -z "$files" ]; then
    echo "none"
    return
  fi

  local repo_tests=() module_tests=() needs_docs=0 needs_lint=0 needs_all=0 f
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    case "$f" in
      docs/*|*.md)
        needs_docs=1
        ;;
      lint/*)
        needs_lint=1
        ;;
      tests/*.test.ts)
        if [ -f "$f" ] || [ -n "${GUILD_TEST_CHANGED+set}" ]; then
          repo_tests+=("$f")
        fi
        ;;
      modules/*/tests/*.test.ts)
        if [ -f "$f" ] || [ -n "${GUILD_TEST_CHANGED+set}" ]; then
          module_tests+=("$f")
        fi
        ;;
      *)
        needs_all=1
        ;;
    esac
  done <<<"$files"

  if [ "$needs_all" -eq 1 ]; then
    echo "all"
    return
  fi

  if [ "$needs_docs" -eq 1 ]; then
    repo_tests+=("tests/docs-check.test.ts")
  fi
  if [ "$needs_lint" -eq 1 ]; then
    repo_tests+=(
      "tests/docs-check.test.ts"
      "tests/upcasters-check.test.ts"
      "tests/file-size-check.test.ts"
      "tests/arch-check.test.ts"
      "tests/test-time-check.test.ts"
      "tests/rules.test.ts"
      "tests/vitest-half-timeout.test.ts"
    )
  fi

  local parts=()
  if [ "${#module_tests[@]}" -gt 0 ]; then
    local uniq_mod
    uniq_mod="$(printf '%s\n' "${module_tests[@]}" | LC_ALL=C sort -u | paste -sd' ' -)"
    parts+=("modules:${uniq_mod}")
  fi
  if [ "${#repo_tests[@]}" -gt 0 ]; then
    local uniq_repo
    uniq_repo="$(printf '%s\n' "${repo_tests[@]}" | LC_ALL=C sort -u | paste -sd' ' -)"
    parts+=("repo:${uniq_repo}")
  fi

  if [ "${#parts[@]}" -eq 0 ]; then
    echo "none"
    return
  fi
  printf 'scoped %s\n' "$(printf '%s\n' "${parts[@]}" | paste -sd';' -)"
}

files="$(changed_files | sed '/^$/d')"
if [ "$all" -eq 1 ]; then
  selected="all"
else
  selected="$(plan "$files")"
fi

if [ "$plan_only" -eq 1 ]; then
  echo "$selected"
  exit 0
fi

case "$selected" in
  none)
    echo "test: nothing changed against ${GUILD_MAIN:-origin/main}; just test --all runs everything"
    exit 0
    ;;
  all)
    echo "test: all"
    # Both suites read the checked bundle. Each owns its scratch installation.
    source scripts/parallel.sh
    run_bg installation just test-ci installation
    run_bg vitest pnpm exec vitest run --project modules --project repo
    wait_all
    ;;
  scoped\ *)
    echo "test: ${selected}"
    spec="${selected#scoped }"
    IFS=';' read -r -a groups <<<"$spec"
    for group in "${groups[@]}"; do
      project="${group%%:*}"
      targets="${group#*:}"
      read -r -a target_arr <<<"$targets"
      pnpm exec vitest run --project "$project" "${target_arr[@]}"
    done
    ;;
esac
