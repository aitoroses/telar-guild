#!/usr/bin/env bash
set -euo pipefail

telar_bin=""
installation=""
upgrade_from=""
phase=""
work_dir=""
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
    --phase) phase="$2"; shift 2 ;;
    --work) work_dir="$2"; shift 2 ;;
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
case "$phase" in
  "")
    if [ -n "$work_dir" ]; then
      printf 'verify-guide: --work requires --phase\n' >&2
      exit 2
    fi
    ;;
  init | host | outputs)
    if [ -n "$upgrade_from" ]; then
      printf 'verify-guide: --phase %s takes no --upgrade-from\n' "$phase" >&2
      exit 2
    fi
    if [ -z "$work_dir" ]; then
      printf 'verify-guide: --phase %s requires --work\n' "$phase" >&2
      exit 2
    fi
    ;;
  upgrade-setup | upgrade-adopt | upgrade-verify)
    if [ -z "$upgrade_from" ] || [ -z "$work_dir" ]; then
      printf 'verify-guide: --phase %s requires --upgrade-from and --work\n' "$phase" >&2
      exit 2
    fi
    ;;
  *)
    printf 'verify-guide: --phase must be init, host, outputs, upgrade-setup, upgrade-adopt or upgrade-verify\n' >&2
    exit 2
    ;;
esac
if [ -z "$expected_tag" ]; then
  expected_tag="v$(jq -r '.["."]' "$rp_manifest")"
fi

if [ -n "$work_dir" ]; then
  mkdir -p "$work_dir"
  work="$(cd "$work_dir" && pwd)"
else
  if [ -n "${TMPDIR:-}" ]; then
    scratch_base="$TMPDIR"
  elif [ -d /dev/shm ] && [ -w /dev/shm ]; then
    scratch_base="/dev/shm"
  else
    scratch_base="/tmp"
  fi
  work="$(mktemp -d "${scratch_base%/}/verify-guide.XXXXXX")"
fi
readme_job=""
examples_job=""
trap 'for job in "$readme_job" "$examples_job"; do if [ -n "$job" ]; then wait "$job" 2>/dev/null || true; fi; done; if [ -z "$work_dir" ]; then rm -rf "$work"; fi' EXIT

mkdir -p "$work/bin" "$work/readme-home" "$work/readme-team" "$work/guide-home" "$work/acme-team"
ln -sfn "$telar_bin" "$work/bin/telar"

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

extract_rp_examples() {
  awk -v out="$2" '
    /x-release-please-start-version/ { rp = 1; next }
    /x-release-please-end/ { rp = 0; next }
    rp && !fence && $0 == "```ts" { fence = 1; n++; next }
    fence && $0 == "```" { fence = 0; next }
    fence { print > (out "/example-" n ".ts") }
  ' "$1"
}

check_rp_examples() {
  local example n team home
  mkdir -p "$work/rp-examples"
  extract_rp_examples "$guide" "$work/rp-examples"
  for example in "$work"/rp-examples/example-*.ts; do
    [ -e "$example" ] || continue
    cmp -s "$example" "$guide_config" && continue
    n="$(basename "$example" .ts)"
    if [ "$(head -n 1 "$example")" != "$expected_guide_import" ]; then
      printf 'verify-guide: %s release-please %s must start with %s\n' "$guide" "$n" "$expected_guide_import" >&2
      exit 1
    fi
    team="$work/rp-$n-team"
    home="$work/rp-$n-home"
    mkdir -p "$team" "$home"
    run_telar "$team" "$home" init "$install_spec" > /dev/null
    {
      head -n 1 "$team/telar.config.ts"
      tail -n +2 "$example"
    } > "$work/rp-$n.ts"
    mv "$work/rp-$n.ts" "$team/telar.config.ts"
    if ! run_telar "$team" "$home" check > "$work/rp-$n-check.txt" 2>&1; then
      printf 'verify-guide: %s release-please %s fails telar check:\n' "$guide" "$n" >&2
      cat "$work/rp-$n-check.txt" >&2
      exit 1
    fi
  done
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

for rp_doc in "README.md" "docs/how-to/configure-your-team.md"; do
  if ! jq -e --arg path "$rp_doc" 'any(.packages["."]["extra-files"][]?; (. == $path) or (type == "object" and .path == $path and .type == "generic"))' "$rp_config" >/dev/null; then
    printf 'verify-guide: %s does not track %s as a generic extra-file\n' "$rp_config" "$rp_doc" >&2
    exit 1
  fi
done

extract_rp_block() {
  local file="$1"
  awk '
    /x-release-please-start-version/ { inside = 1; found = 1; next }
    /x-release-please-end/ { if (found) exit; next }
    inside { print }
    END { if (!found) exit 1 }
  ' "$file"
}

readme_block="$(extract_rp_block "$readme")" || {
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

guide_rp_block="$(extract_rp_block "$guide")" || {
  printf 'verify-guide: %s is missing x-release-please-start-version markers\n' "$guide" >&2
  exit 1
}
expected_guide_import="import { \"guild\" as installation } from \"github:${repo}@${expected_tag}\";"
if ! grep -qxF "$expected_guide_import" <<<"$guide_rp_block"; then
  printf 'verify-guide: %s release-please block must contain %s\n' "$guide" "$expected_guide_import" >&2
  exit 1
fi

expected_init="$work/expected-init.txt"
guide_config="$work/guide-config.ts"
expected_check="$work/expected-check.txt"
expected_status="$work/expected-status.json"
expected_replay="$work/expected-replay.txt"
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

extract_section_block "$guide" "## 7. " "sh" 1 > "$upgrade_cmds"
if ! awk '/^telar update$/ { upd = NR } /^telar check$/ { chk = NR } /^telar host --once$/ { hosted = NR } /^telar adopt\b/ { bad = 1 } END { exit !(upd > 0 && chk > upd && hosted > chk && !bad) }' "$upgrade_cmds"; then
  printf 'verify-guide: %s section 7 must run telar update, telar check, then telar host --once (no telar adopt)\n' "$guide" >&2
  exit 1
fi

guide_first="$(head -n 1 "$guide_config")"
if [ "$guide_first" != "$expected_guide_import" ]; then
  printf 'verify-guide: step 2 telar.config.ts block must start with %s (got %s)\n' "$expected_guide_import" "$guide_first" >&2
  exit 1
fi

# Without --phase the guide walk runs whole. With it, one phase runs on a --work dir its
# earlier phases left.
in_phase() {
  [ -z "$phase" ] || [ "$phase" = "$1" ]
}
require_phase() {
  if [ -n "$phase" ] && [ ! -f "$work/guide-$1.done" ]; then
    printf 'verify-guide: --phase %s needs the --work dir of a finished --phase %s\n' "$phase" "$1" >&2
    exit 1
  fi
}

if in_phase init; then
  check_rp_examples &
  examples_job=$!
  run_telar "$work/acme-team" "$work/guide-home" init "$install_spec" > "$work/actual-init.txt"
  assert_equal "step 1 telar init output" "$expected_init" "$work/actual-init.txt"
  init_import="$(head -n 1 "$work/acme-team/telar.config.ts")"

  if [ ! -f "$installation" ] && [ "$init_import" != "$guide_first" ]; then
    printf 'verify-guide: step 2 import (%s) does not match telar init output (%s)\n' "$guide_first" "$init_import" >&2
    exit 1
  fi
  {
    printf '%s\n' "$init_import"
    tail -n +2 "$guide_config"
  } > "$work/acme-team/telar.config.ts"

  if ! run_telar "$work/acme-team" "$work/guide-home" check > "$work/actual-check.txt" 2> "$work/actual-check-err.txt"; then
    printf 'verify-guide: %s step 3 fails telar check:\n' "$guide" >&2
    cat "$work/actual-check.txt" "$work/actual-check-err.txt" >&2
    exit 1
  fi
  run_telar "$work/acme-team" "$work/guide-home" update > "$work/actual-update.txt"
  assert_equal "step 3 telar check output" "$expected_check" "$work/actual-check.txt"
  if ! wait "$examples_job"; then
    examples_job=""
    exit 1
  fi
  examples_job=""

  if [ -n "$phase" ]; then
    : > "$work/guide-init.done"
    printf 'verify-guide: steps 1-3 verified in %s\n' "$work"
    exit 0
  fi
fi

if in_phase host; then
  require_phase init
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

  if [ -n "$phase" ]; then
    : > "$work/guide-host.done"
    printf 'verify-guide: step 4 verified in %s\n' "$work"
    exit 0
  fi
fi

if in_phase outputs; then
  require_phase host
  rm -rf "$work/readme-team" "$work/readme-home"
  mkdir -p "$work/readme-team" "$work/readme-home"
  (
    run_telar "$work/readme-team" "$work/readme-home" init "$install_spec" > "$work/readme-init.txt"
    run_telar "$work/readme-team" "$work/readme-home" check > "$work/readme-check.txt"
  ) &
  readme_job=$!

  run_telar "$work/acme-team" "$work/guide-home" status --json > "$work/actual-status-raw.json"
  if ! jq -e '.format == "telar.status/2" and .instances[0].host == "paused" and (.instances[0].lastPassAt | type == "number" and . > 0)' "$work/actual-status-raw.json" > /dev/null; then
    printf 'verify-guide: step 5 telar status must report telar.status/2 with host=paused and numeric lastPassAt:\n' >&2
    cat "$work/actual-status-raw.json" >&2
    exit 1
  fi
  norm_status='
    .instances |= map(
      .lastPassAt = 0
      | .lastPassAgeMs = 0
      | .telarVersion = "0.0.0"
      | .installVersion = "<installVersion>"
      | .imports = ["<installation>"]
      | if .disk then .disk |= (.shareBytes = 0 | .stateBytes = 0 | .totalBytes = 0) else . end
    )
    | .yourTurn |= map(.sinceMs = 0 | .ageMs = 0)
    | .running |= map(.sinceMs = 0 | .ageMs = 0)
    | .waiting |= map(.sinceMs = 0 | .ageMs = 0)
    | .stuck |= map(.sinceMs = 0 | .ageMs = 0)
  '
  jq -S "$norm_status" "$expected_status" > "$work/expected-status-norm.json"
  jq -S "$norm_status" "$work/actual-status-raw.json" > "$work/actual-status-norm.json"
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

  show_seat="s-000001"
  seat_view="$(cd "$work/acme-team" && env -i PATH="$work/bin:/usr/bin:/bin" HOME="$work/guide-home" TELAR_SEAT="acme/$show_seat" telar show --json)"
  if [ "$(jq -r '.format' <<<"$seat_view")" != "telar.show/2" ] || [ "$(jq -r '.seat.id' <<<"$seat_view")" != "$show_seat" ] || [ "$(jq -r '.seat.role' <<<"$seat_view")" != "chief-of-staff" ]; then
    printf 'verify-guide: step 6 TELAR_SEAT=acme/%s telar show --json did not return that seat view:\n%s\n' "$show_seat" "$seat_view" >&2
    exit 1
  fi

  show_err="$work/show-invalid-seat.txt"
  show_status=0
  (cd "$work/acme-team" && env -i PATH="$work/bin:/usr/bin:/bin" HOME="$work/guide-home" TELAR_SEAT=s-000001 telar show > "$show_err" 2> /dev/null) || show_status=$?
  if [ "$show_status" -eq 0 ]; then
    printf 'verify-guide: expected TELAR_SEAT=s-000001 telar show to fail with INVALID_SEAT\n' >&2
    exit 1
  fi
  # The refusal's code ends its message's last line, the one before "  try: <fix>".
  show_refusal_end="$(awk '/^error: / { seen = 1 } seen && /^  try: / { exit } seen { last = $0 } END { print last }' "$show_err")"
  if [ "$show_status" -ne 1 ] || [[ $show_refusal_end != *" (INVALID_SEAT)" ]]; then
    printf 'verify-guide: expected INVALID_SEAT for bare seat id, got:\n' >&2
    cat "$show_err" >&2
    exit 1
  fi

  if ! wait "$readme_job"; then
    readme_job=""
    printf 'verify-guide: README telar init or telar check failed\n' >&2
    exit 1
  fi
  readme_job=""
  assert_equal "README telar init output" "$expected_init" "$work/readme-init.txt"
fi

if [ -n "$upgrade_from" ]; then
  prev_spec="$(stage_installation "$upgrade_from" "prev-installation")"
  upgrade_state="$work/upgrade-state.sh"
  checked_hash=""
  if [ "$phase" = "upgrade-adopt" ] || [ "$phase" = "upgrade-verify" ]; then
    if [ ! -f "$upgrade_state" ]; then
      printf 'verify-guide: --phase %s needs the --work dir of a finished --phase upgrade-setup\n' "$phase" >&2
      exit 1
    fi
    . "$upgrade_state"
  else
    mkdir -p "$work/upgrade-home" "$work/upgrade-team"

    run_telar "$work/upgrade-team" "$work/upgrade-home" init "$prev_spec" > /dev/null
    prev_import="$(head -n 1 "$work/upgrade-team/telar.config.ts")"
    if [ -n "$phase" ]; then
      init_import="${prev_import%%"$prev_spec"*}${install_spec}${prev_import#*"$prev_spec"}"
    fi
    cat > "$work/upgrade-team/telar.config.ts" <<EOF
$prev_import

export default installation.config({
  name: "acme",
  areas: [{ id: "acme" }],
  initialCases: [
    {
      area: "acme",
      title: "Getting started",
      question: "What should we ship first?",
    },
  ],
  seating: {
    roles: {
      area: { manual: true },
      user: { manual: true },
      "chief-of-staff": { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      verifier: { manual: true },
      reviewer: { manual: true },
    },
  },
});
EOF

    check_before="$(run_telar "$work/upgrade-team" "$work/upgrade-home" check)"
    run_telar "$work/upgrade-team" "$work/upgrade-home" update > /dev/null
    prev_cases_hash="$(sed -nE 's/.*cases ([0-9a-f]+)\)$/\1/p' <<<"$check_before")"
    if [ -z "$prev_cases_hash" ]; then
      printf 'verify-guide: could not read pre-upgrade cases hash from:\n%s\n' "$check_before" >&2
      exit 1
    fi
    run_telar "$work/upgrade-team" "$work/upgrade-home" host --once > /dev/null

    cos_seat=""
    for cand in s-000001 s-000002 s-000003 s-000004; do
      cand_json="$(cd "$work/upgrade-team" && env -i PATH="$work/bin:/usr/bin:/bin" HOME="$work/upgrade-home" TELAR_SEAT="acme/$cand" telar show --json 2>/dev/null || true)"
      cand_role="$(jq -r '.seat.role // empty' <<<"$cand_json" 2>/dev/null || true)"
      case "$cand_role" in
        chief-of-staff) [ -z "$cos_seat" ] && cos_seat="$cand" ;;
      esac
    done
    if [ -z "$cos_seat" ]; then
      printf 'verify-guide: expected an active manual chief-of-staff seat after host --once\n' >&2
      exit 1
    fi
  fi
  if [ "$phase" = "upgrade-setup" ]; then
    printf 'init_import=%q\nprev_cases_hash=%q\ncos_seat=%q\n' \
      "$init_import" "$prev_cases_hash" "$cos_seat" > "$upgrade_state"
    printf 'verify-guide: step 7 upgrade setup from %s saved in %s\n' "$upgrade_from" "$work"
    exit 0
  fi

  if [ "$phase" != "upgrade-verify" ]; then
    {
      printf '%s\n' "$init_import"
      tail -n +2 "$guide_config"
    } | awk '
      /^  seating: \{$/ {
        print "  initialCases: ["
        print "    {"
        print "      area: \"acme\","
        print "      title: \"After upgrade\","
        print "      question: \"Opened on adopted version?\","
        print "    },"
        print "  ],"
        inserted = 1
      }
      { print }
      END { if (!inserted) exit 1 }
    ' > "$work/upgrade-team/telar.config.ts.next"
    mv "$work/upgrade-team/telar.config.ts.next" "$work/upgrade-team/telar.config.ts"

    checked_hash=""
    delta_out=""
    while IFS= read -r cmd; do
      [ -z "$cmd" ] && continue
      read -r -a parts <<<"$cmd"
      if [ "${parts[0]}" != "telar" ]; then
        printf 'verify-guide: unexpected command in step 7 upgrade block: %s\n' "$cmd" >&2
        exit 1
      fi
      out="$(run_telar "$work/upgrade-team" "$work/upgrade-home" "${parts[@]:1}")"
      case "${parts[1]:-}" in
        update)
          delta_out="$out"
          ;;
        check)
          checked_hash="$(sed -nE 's/^CHECKED .* cases ([0-9a-f]+)\)$/\1/p' <<<"$out")"
          if [ -z "$checked_hash" ] || [ "$checked_hash" = "$prev_cases_hash" ]; then
            printf 'verify-guide: step 7 telar check did not produce a new cases hash:\n%s\n' "$out" >&2
            exit 1
          fi
          combined_delta="${delta_out}
${out}"
          if ! grep -qE "^cases ${prev_cases_hash} -> ${checked_hash}$" <<<"$combined_delta" \
            || ! grep -qE "^rules [0-9a-f]+ -> [0-9a-f]+$" <<<"$combined_delta" \
            || ! grep -qF "open cases: 2" <<<"$combined_delta"; then
            printf 'verify-guide: step 7 telar update/check did not print expected delta:\n%s\n' "$combined_delta" >&2
            exit 1
          fi
          ;;
        host)
          if [ -n "$out" ]; then
            printf 'verify-guide: step 7 telar host --once printed unexpected output:\n%s\n' "$out" >&2
            exit 1
          fi
          ;;
      esac
    done < "$upgrade_cmds"

    if [ -z "$checked_hash" ]; then
      printf 'verify-guide: step 7 did not run telar check\n' >&2
      exit 1
    fi
  fi

  if [ "$phase" = "upgrade-adopt" ]; then
    printf 'checked_hash=%q\n' "$checked_hash" >> "$upgrade_state"
    printf 'verify-guide: step 7 upgrade adopt from %s saved in %s\n' "$upgrade_from" "$work"
    exit 0
  fi

  if [ -z "$checked_hash" ]; then
    printf 'verify-guide: --phase upgrade-verify needs the --work dir of a finished --phase upgrade-adopt\n' >&2
    exit 1
  fi

  cat > "$work/open-topic-after-upgrade.json" <<'EOF'
{
  "_tag": "OpenTopic",
  "kind": "subject",
  "title": "Child after upgrade",
  "doneWhen": "Child adopts new spec",
  "first": "Verify standing-parent child adoption"
}
EOF
  (cd "$work/upgrade-team" && env -i PATH="$work/bin:/usr/bin:/bin" HOME="$work/upgrade-home" TELAR_SEAT="acme/$cos_seat" telar answer c-000001 "$work/open-topic-after-upgrade.json" > /dev/null)

  case_json_to() {
    (cd "$work/upgrade-team" && env -i PATH="$work/bin:/usr/bin:/bin" HOME="$work/upgrade-home" TELAR_SEAT="acme/$cos_seat" telar case "$1" --json > "$2")
  }
  case_json_to c-000001 "$work/upgrade-c1.json" & p1=$!
  case_json_to c-000002 "$work/upgrade-c2.json" & p2=$!
  case_json_to c-000003 "$work/upgrade-c3.json" & p3=$!
  case_json_to c-000004 "$work/upgrade-c4.json" & p4=$!
  run_telar "$work/upgrade-team" "$work/upgrade-home" replay > "$work/upgrade-replay.txt" & p5=$!
  for pid in "$p1" "$p2" "$p3" "$p4" "$p5"; do
    wait "$pid"
  done

  old_case_spec="$(jq -r '.spec.version // empty' "$work/upgrade-c2.json")"
  if [ "$old_case_spec" != "$checked_hash" ]; then
    printf 'verify-guide: pre-upgrade case c-000002 is on %s instead of moving to adopted %s\n' "${old_case_spec:-missing}" "$checked_hash" >&2
    exit 1
  fi
  new_case_spec="$(jq -r '.spec.version // empty' "$work/upgrade-c3.json")"
  if [ "$new_case_spec" != "$checked_hash" ]; then
    printf 'verify-guide: post-upgrade case c-000003 opened on %s instead of adopted %s\n' "${new_case_spec:-missing}" "$checked_hash" >&2
    exit 1
  fi
  root_area_spec="$(jq -r '.spec.version // empty' "$work/upgrade-c1.json")"
  if [ "$root_area_spec" != "$checked_hash" ]; then
    printf 'verify-guide: pre-upgrade root area c-000001 is on %s instead of moving to adopted %s\n' "${root_area_spec:-missing}" "$checked_hash" >&2
    exit 1
  fi
  child_parent="$(jq -r '.parent // empty' "$work/upgrade-c4.json")"
  if [ "$child_parent" != "c-000001" ]; then
    printf 'verify-guide: expected c-000004 parent c-000001, got %s\n' "${child_parent:-missing}" >&2
    exit 1
  fi
  child_spec="$(jq -r '.spec.version // empty' "$work/upgrade-c4.json")"
  if [ "$child_spec" != "$checked_hash" ]; then
    printf 'verify-guide: standing-parent child c-000004 opened on %s instead of adopted %s\n' "${child_spec:-missing}" "$checked_hash" >&2
    exit 1
  fi
  upgrade_replay="$(cat "$work/upgrade-replay.txt")"
  if ! grep -q '^REPLAY_OK ' <<<"$upgrade_replay"; then
    printf 'verify-guide: upgrade telar replay did not print REPLAY_OK:\n%s\n' "$upgrade_replay" >&2
    exit 1
  fi
fi

if [ "$phase" = "upgrade-verify" ]; then
  printf 'verify-guide: step 7 upgrade from %s verified under env -i\n' "$upgrade_from"
else
  printf 'verify-guide: README (%s) and %s verified under env -i\n' "$expected_tag" "$guide"
fi
