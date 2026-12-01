#!/usr/bin/env bash
set -euo pipefail

telar_bin=""
installation=""
upgrade_from=""
expected_tag=""
repo="aitoroses/telar-guild"
readme="README.md"
guide="docs/how-to/configure-your-team.md"
rp_config="release-please-config.json"
rp_manifest=".release-please-manifest.json"

while [ $# -gt 0 ]; do
  case "$1" in
    --telar) telar_bin="$2"; shift 2 ;;
    --installation) installation="$2"; shift 2 ;;
    --upgrade-from) upgrade_from="$2"; shift 2 ;;
    --tag) expected_tag="$2"; shift 2 ;;
    --repo) repo="$2"; shift 2 ;;
    --readme) readme="$2"; shift 2 ;;
    --guide) guide="$2"; shift 2 ;;
    --rp-config) rp_config="$2"; shift 2 ;;
    --rp-manifest) rp_manifest="$2"; shift 2 ;;
    *)
      printf 'verify-guide: unknown argument: %s\n' "$1" >&2
      exit 2
      ;;
  esac
done

if [ -z "$telar_bin" ]; then
  telar_bin="$(command -v telar)"
fi
if [ -z "$installation" ]; then
  printf 'verify-guide: --installation is required\n' >&2
  exit 2
fi
if [ -z "$expected_tag" ]; then
  expected_tag="v$(jq -r '.["."]' "$rp_manifest")"
fi

if [ -n "${TMPDIR:-}" ]; then
  scratch_base="$TMPDIR"
elif [ -d /dev/shm ] && [ -w /dev/shm ]; then
  scratch_base="/dev/shm"
else
  scratch_base="/tmp"
fi
work="$(mktemp -d "${scratch_base%/}/verify-guide.XXXXXX")"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/bin" "$work/readme-home" "$work/readme-team" "$work/guide-home" "$work/acme-team"
ln -s "$telar_bin" "$work/bin/telar"

stage_installation() {
  local spec="$1"
  local subdir="$2"
  if [ -f "$spec" ]; then
    local src_dir src_name
    src_dir="$(cd "$(dirname "$spec")" && pwd)"
    src_name="$(basename "$spec")"
    mkdir -p "$work/$subdir"
    cp "$src_dir/$src_name" "$work/$subdir/$src_name"
    if [ -f "$src_dir/installation.d.mts" ]; then
      cp "$src_dir/installation.d.mts" "$work/$subdir/installation.d.mts"
    fi
    printf '../%s/%s\n' "$subdir" "$src_name"
  else
    printf '%s\n' "$spec"
  fi
}

install_spec="$(stage_installation "$installation" "installation")"

run_telar() {
  local dir="$1"
  local home="$2"
  shift 2
  (
    cd "$dir"
    env -i PATH="$work/bin:/usr/bin:/bin" HOME="$home" telar "$@"
  )
}

run_telar_with_bin() {
  local bin_dir="$1"
  local dir="$2"
  local home="$3"
  shift 3
  (
    cd "$dir"
    env -i PATH="$bin_dir:/usr/bin:/bin" HOME="$home" telar "$@"
  )
}

extract_section_block() {
  local file="$1"
  local heading="$2"
  local lang="$3"
  local nth="${4:-1}"
  awk -v heading="$heading" -v lang="$lang" -v nth="$nth" '
    index($0, heading) == 1 { in_section = 1; next }
    in_section && /^## / { in_section = 0 }
    in_section && !in_fence && $0 == ("```" lang) {
      count++
      if (count == nth) {
        in_fence = 1
        found = 1
        next
      }
    }
    in_fence && $0 == "```" { exit 0 }
    in_fence { print }
    END { if (!found) exit 1 }
  ' "$file"
}

assert_equal() {
  local label="$1"
  local expected_file="$2"
  local actual_file="$3"
  if ! diff -u "$expected_file" "$actual_file" >&2; then
    printf 'verify-guide: %s drifted from %s\n' "$label" "$guide" >&2
    exit 1
  fi
}

if ! jq -e '.packages["."]["extra-files"][]? | (. == "README.md") or (type == "object" and .path == "README.md" and .type == "generic")' "$rp_config" >/dev/null; then
  printf 'verify-guide: %s does not track README.md as a generic extra-file\n' "$rp_config" >&2
  exit 1
fi

readme_block="$(awk '
  /x-release-please-start-version/ { inside = 1; found = 1; next }
  /x-release-please-end/ { inside = 0; next }
  inside { print }
  END { if (!found) exit 1 }
' "$readme")" || {
  printf 'verify-guide: %s is missing x-release-please-start-version markers\n' "$readme" >&2
  exit 1
}

expected_readme_init="telar init github:${repo}@${expected_tag}"
if ! grep -qxF "$expected_readme_init" <<<"$readme_block"; then
  printf 'verify-guide: %s release-please block must contain %s\n' "$readme" "$expected_readme_init" >&2
  exit 1
fi
if ! grep -qxF "telar check" <<<"$readme_block"; then
  printf 'verify-guide: %s release-please block must contain "telar check"\n' "$readme" >&2
  exit 1
fi

expected_init="$work/expected-init.txt"
guide_config="$work/guide-config.ts"
expected_check="$work/expected-check.txt"
expected_status="$work/expected-status.json"
expected_replay="$work/expected-replay.txt"
upgrade_seating="$work/upgrade-seating.ts"
upgrade_seat_cmd="$work/upgrade-seat-cmd.sh"
upgrade_cmds="$work/upgrade-cmds.sh"

extract_section_block "$guide" "## 1. " "text" 1 > "$expected_init"
extract_section_block "$guide" "## 2. " "ts" 1 > "$guide_config"
extract_section_block "$guide" "## 3. " "text" 1 > "$expected_check"
extract_section_block "$guide" "## 5. " "json" 1 > "$expected_status"
extract_section_block "$guide" "## 5. " "text" 1 > "$expected_replay"

show_block="$(extract_section_block "$guide" "## 6. " "sh" 1)"
if ! grep -qE 'TELAR_SEAT=acme/[^[:space:]]+[[:space:]]+telar show' <<<"$show_block"; then
  printf 'verify-guide: %s section 6 must document TELAR_SEAT=acme/<seat> telar show\n' "$guide" >&2
  exit 1
fi

extract_section_block "$guide" "## 7. " "ts" 1 > "$upgrade_seating"
extract_section_block "$guide" "## 7. " "sh" 1 > "$upgrade_seat_cmd"
extract_section_block "$guide" "## 7. " "sh" 2 > "$upgrade_cmds"

if ! grep -q 'binding: "all"' "$upgrade_seating"; then
  printf 'verify-guide: %s section 7 seating block must bind user with binding: "all"\n' "$guide" >&2
  exit 1
fi
if ! grep -qxF "telar host --once" "$upgrade_seat_cmd"; then
  printf 'verify-guide: %s section 7 must run telar host --once to bind the user seat\n' "$guide" >&2
  exit 1
fi
if ! awk '/^telar adopt$/ { adopted = NR } /^telar host --once$/ { hosted = NR } END { exit !(adopted > 0 && hosted > adopted) }' "$upgrade_cmds"; then
  printf 'verify-guide: %s section 7 must run telar adopt before telar host --once\n' "$guide" >&2
  exit 1
fi

run_telar "$work/readme-team" "$work/readme-home" init "$install_spec" > "$work/readme-init.txt"
assert_equal "README telar init output" "$expected_init" "$work/readme-init.txt"
run_telar "$work/readme-team" "$work/readme-home" check > "$work/readme-check.txt"

run_telar "$work/acme-team" "$work/guide-home" init "$install_spec" > "$work/actual-init.txt"
assert_equal "step 1 telar init output" "$expected_init" "$work/actual-init.txt"

init_import="$(head -n 1 "$work/acme-team/telar.config.ts")"
guide_first="$(head -n 1 "$guide_config")"
if [[ "$guide_first" != import\ * ]]; then
  printf 'verify-guide: step 2 telar.config.ts block must start with an import line\n' >&2
  exit 1
fi
{
  printf '%s\n' "$init_import"
  tail -n +2 "$guide_config"
} > "$work/acme-team/telar.config.ts"

run_telar "$work/acme-team" "$work/guide-home" update > "$work/actual-update.txt"
run_telar "$work/acme-team" "$work/guide-home" check > "$work/actual-check.txt"
assert_equal "step 3 telar check output" "$expected_check" "$work/actual-check.txt"

if ! run_telar "$work/acme-team" "$work/guide-home" host --once > "$work/actual-host-1.txt" 2>&1; then
  printf 'verify-guide: step 4 telar host --once failed:\n' >&2
  cat "$work/actual-host-1.txt" >&2
  exit 1
fi
if [ -s "$work/actual-host-1.txt" ]; then
  printf 'verify-guide: step 4 telar host --once printed unexpected output:\n' >&2
  cat "$work/actual-host-1.txt" >&2
  exit 1
fi

if ! run_telar "$work/acme-team" "$work/guide-home" host --once > "$work/actual-host-2.txt" 2>&1; then
  printf 'verify-guide: repeated telar host --once failed:\n' >&2
  cat "$work/actual-host-2.txt" >&2
  exit 1
fi
if [ -s "$work/actual-host-2.txt" ]; then
  printf 'verify-guide: repeated telar host --once printed unexpected output:\n' >&2
  cat "$work/actual-host-2.txt" >&2
  exit 1
fi

run_telar "$work/acme-team" "$work/guide-home" status > "$work/actual-status-raw.json"
jq -S . "$expected_status" > "$work/expected-status-norm.json"
jq -S . "$work/actual-status-raw.json" > "$work/actual-status-norm.json"
assert_equal "step 5 telar status output" "$work/expected-status-norm.json" "$work/actual-status-norm.json"

run_telar "$work/acme-team" "$work/guide-home" replay > "$work/actual-replay-raw.txt"
expected_trail_path="$work/guide-home/.local/share/telar/acme/trail.sqlite"
if ! grep -qF "($expected_trail_path):" "$work/actual-replay-raw.txt"; then
  printf 'verify-guide: step 5 telar replay did not point at %s\n' "$expected_trail_path" >&2
  cat "$work/actual-replay-raw.txt" >&2
  exit 1
fi
sed -E 's|\([^)]*/\.local/share/telar/acme/trail\.sqlite\)|(<HOME>/.local/share/telar/acme/trail.sqlite)|' "$expected_replay" > "$work/expected-replay-norm.txt"
sed -E 's|\([^)]*/\.local/share/telar/acme/trail\.sqlite\)|(<HOME>/.local/share/telar/acme/trail.sqlite)|' "$work/actual-replay-raw.txt" > "$work/actual-replay-norm.txt"
assert_equal "step 5 telar replay output" "$work/expected-replay-norm.txt" "$work/actual-replay-norm.txt"

show_err="$work/show-invalid-seat.json"
if (cd "$work/acme-team" && env -i PATH="$work/bin:/usr/bin:/bin" HOME="$work/guide-home" TELAR_SEAT=s-000001 telar show > /dev/null 2> "$show_err"); then
  printf 'verify-guide: expected TELAR_SEAT=s-000001 telar show to fail with INVALID_SEAT\n' >&2
  exit 1
fi
if [ "$(jq -r .code "$show_err")" != "INVALID_SEAT" ]; then
  printf 'verify-guide: expected INVALID_SEAT for bare seat id, got:\n' >&2
  cat "$show_err" >&2
  exit 1
fi

if [ -n "$upgrade_from" ]; then
  prev_spec="$(stage_installation "$upgrade_from" "prev-installation")"
  mkdir -p "$work/upgrade-bin" "$work/upgrade-home" "$work/upgrade-team"
  ln -s "$telar_bin" "$work/upgrade-bin/telar"
  cat > "$work/upgrade-bin/bb" <<'EOF'
#!/bin/sh
set -eu
case "${2:-}" in
  spawn) cat >/dev/null; printf '{"id":"thread-1"}\n' ;;
  tell) cat >/dev/null; printf '{"ok":true}\n' ;;
  show) printf '{"thread":{"id":"%s","projectId":"proj_1","environmentId":"env_1","providerId":"acp","title":"telar","status":"active","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1,"updatedAt":1,"runtime":{"displayStatus":"active"}}}\n' "$3" ;;
  archive) printf '{"ok":true}\n' ;;
esac
EOF
  chmod +x "$work/upgrade-bin/bb"

  run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" init "$prev_spec" > /dev/null
  prev_import="$(head -n 1 "$work/upgrade-team/telar.config.ts")"
  {
    printf '%s\n' "$prev_import"
    tail -n +2 "$guide_config"
  } > "$work/upgrade-team/telar.config.ts"

  run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" update > /dev/null
  run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" check > /dev/null
  run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" host --once > /dev/null
  prev_seats="$(run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" status | jq '.seats | length')"
  if [ "$prev_seats" != "0" ]; then
    printf 'verify-guide: expected 0 seats before step 7 seating change, got %s\n' "$prev_seats" >&2
    exit 1
  fi

  awk -v seating_file="$upgrade_seating" '
    /^  seating: \{$/ {
      while ((getline line < seating_file) > 0) print line
      close(seating_file)
      skip = 1
      replaced = 1
      next
    }
    skip && /^  \},$/ { skip = 0; next }
    !skip { print }
    END { if (!replaced) exit 1 }
  ' "$work/upgrade-team/telar.config.ts" > "$work/upgrade-team/telar.config.ts.next"
  mv "$work/upgrade-team/telar.config.ts.next" "$work/upgrade-team/telar.config.ts"

  while IFS= read -r cmd; do
    [ -z "$cmd" ] && continue
    read -r -a parts <<<"$cmd"
    if [ "${parts[0]}" != "telar" ]; then
      printf 'verify-guide: unexpected command in step 7 seating block: %s\n' "$cmd" >&2
      exit 1
    fi
    run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" "${parts[@]:1}" > /dev/null
  done < "$upgrade_seat_cmd"

  user_seat="$(run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" status | jq -r '.seats[] | select(.role == "user") | .seat')"
  if [ -z "$user_seat" ]; then
    printf 'verify-guide: step 7 did not bind a user seat\n' >&2
    exit 1
  fi

  seat_view="$(cd "$work/upgrade-team" && env -i PATH="$work/upgrade-bin:/usr/bin:/bin" HOME="$work/upgrade-home" TELAR_SEAT="acme/$user_seat" telar show)"
  if [ "$(jq -r '.view + ":" + .seat.role' <<<"$seat_view")" != "seat:user" ]; then
    printf 'verify-guide: step 6 telar show failed for bound seat acme/%s\n' "$user_seat" >&2
    exit 1
  fi

  {
    printf '%s\n' "$init_import"
    tail -n +2 "$work/upgrade-team/telar.config.ts"
  } | awk '
    /^  initialCases: \[$/ { in_cases = 1 }
    in_cases && /^  \],$/ {
      print "    {"
      print "      area: \"web\","
      print "      title: \"After upgrade\","
      print "      question: \"Opened on adopted version?\","
      print "    },"
      in_cases = 0
      inserted = 1
    }
    { print }
    END { if (!inserted) exit 1 }
  ' > "$work/upgrade-team/telar.config.ts.next"
  mv "$work/upgrade-team/telar.config.ts.next" "$work/upgrade-team/telar.config.ts"

  adopted_hash=""
  checked_hash=""
  while IFS= read -r cmd; do
    [ -z "$cmd" ] && continue
    read -r -a parts <<<"$cmd"
    if [ "${parts[0]}" != "telar" ]; then
      printf 'verify-guide: unexpected command in step 7 upgrade block: %s\n' "$cmd" >&2
      exit 1
    fi
    out="$(run_telar_with_bin "$work/upgrade-bin" "$work/upgrade-team" "$work/upgrade-home" "${parts[@]:1}")"
    case "${parts[1]:-}" in
      check)
        checked_hash="$(sed -nE 's/.*cases ([0-9a-f]+)\)$/\1/p' <<<"$out")"
        ;;
      adopt)
        if [ "$(jq -r '.adopted' <<<"$out")" != "true" ]; then
          printf 'verify-guide: step 7 telar adopt did not adopt the new spec:\n%s\n' "$out" >&2
          exit 1
        fi
        adopted_hash="$(jq -r '.casesHash' <<<"$out")"
        ;;
    esac
  done < "$upgrade_cmds"

  if [ -z "$checked_hash" ] || [ "$adopted_hash" != "$checked_hash" ]; then
    printf 'verify-guide: step 7 adopted hash (%s) does not match checked hash (%s)\n' "$adopted_hash" "$checked_hash" >&2
    exit 1
  fi

  after_view="$(cd "$work/upgrade-team" && env -i PATH="$work/upgrade-bin:/usr/bin:/bin" HOME="$work/upgrade-home" TELAR_SEAT="acme/$user_seat" telar show)"
  new_case_spec="$(jq -r '.brief.guide.cases[] | select(.case == "c-000003") | .specVersion' <<<"$after_view")"
  if [ "$new_case_spec" != "$adopted_hash" ]; then
    printf 'verify-guide: post-upgrade case c-000003 opened on %s instead of adopted %s\n' "${new_case_spec:-missing}" "$adopted_hash" >&2
    exit 1
  fi
fi

printf 'verify-guide: README (%s) and %s verified under env -i\n' "$expected_tag" "$guide"
