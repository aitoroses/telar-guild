#!/usr/bin/env bash
set -euo pipefail

telar_bin=""
installation=""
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

work="$(mktemp -d "${TMPDIR:-/tmp}/verify-guide.XXXXXX")"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/bin" "$work/readme-home" "$work/readme-team" "$work/guide-home" "$work/acme-team"
ln -s "$telar_bin" "$work/bin/telar"

if [ -f "$installation" ]; then
  install_dir="$(cd "$(dirname "$installation")" && pwd)"
  install_name="$(basename "$installation")"
  mkdir -p "$work/installation"
  cp "$install_dir/$install_name" "$work/installation/$install_name"
  if [ -f "$install_dir/installation.d.mts" ]; then
    cp "$install_dir/installation.d.mts" "$work/installation/installation.d.mts"
  fi
  install_spec="../installation/$install_name"
else
  install_spec="$installation"
fi

run_telar() {
  local dir="$1"
  local home="$2"
  shift 2
  (
    cd "$dir"
    env -i PATH="$work/bin:/usr/bin:/bin" HOME="$home" telar "$@"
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

upgrade_block="$(extract_section_block "$guide" "## 7. " "sh" 1)"
if ! awk '/^telar adopt$/ { adopted = NR } /^telar host --once$/ { hosted = NR } END { exit !(adopted > 0 && hosted > adopted) }' <<<"$upgrade_block"; then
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

printf 'verify-guide: README (%s) and %s verified under env -i\n' "$expected_tag" "$guide"
