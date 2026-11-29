#!/usr/bin/env bash
# Drives telar-guild through the pinned telar binary. Run from the guild checkout root.
# Usage: verify.sh launch | doctor | evidence | gen [team-config.json] | drive <scenario.json>... | gate | cleanup [--checkout]
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
STATE="$ROOT/.telar/verify"
CHECKOUT="$ROOT/.telar/src"
EVIDENCE_ROOT="${GUILD_VERIFY_EVIDENCE:-$HOME/.local/state/guild-verify}"
PIN_COMMIT="$(jq -r .commit telar-pin.json)"
PIN_VERSION="$(jq -r .version telar-pin.json)"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

die() { echo "FAIL $*" >&2; exit 1; }
run_id() { cat "$STATE/run-id" 2>/dev/null || die "no run; run launch first"; }
evidence() { echo "$EVIDENCE_ROOT/$(run_id)"; }
bin() { cat "$STATE/telar-bin" 2>/dev/null || die "no binary; run launch first"; }

launch() {
  [[ -z "${TELAR_BIN:-}" ]] || die "unset TELAR_BIN; guild refuses a prebuilt binary"
  [[ -z "${TELAR_CHECKOUT:-}" ]] || die "unset TELAR_CHECKOUT; verify.sh manages the private checkout at .telar/src"
  mkdir -p "$STATE"
  if [[ ! -d "$CHECKOUT" ]]; then
    local telar_repo="${TELAR_REPO:-$ROOT/../telar}"
    [[ -d "$telar_repo/.git" || -f "$telar_repo/.git" ]] || die "no telar clone at $telar_repo; set TELAR_REPO"
    git -C "$telar_repo" fetch -q origin "$PIN_COMMIT" 2>/dev/null || true
    git -C "$telar_repo" worktree add -q --detach "$CHECKOUT" "$PIN_COMMIT"
    echo "$telar_repo" >"$STATE/created-checkout"
  fi
  [[ -d node_modules ]] || pnpm install --frozen-lockfile
  node --input-type=module -e \
    'import { resolvePinnedTelarBin } from "./modules/scenarios/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);' \
    >"$STATE/telar-bin"
  [[ -f "$STATE/run-id" ]] || echo "$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)" >"$STATE/run-id"
  mkdir -p "$(evidence)"
  echo "READY bin=$(bin) pin=$PIN_COMMIT evidence=$(evidence)"
}

doctor() {
  local ok=0 head dirty version
  head="$(git -C "$CHECKOUT" rev-parse HEAD 2>/dev/null || echo missing)"
  dirty="$(git -C "$CHECKOUT" status --porcelain --untracked-files=no 2>/dev/null || echo missing)"
  if [[ "$head" == "$PIN_COMMIT" && -z "$dirty" ]]; then echo "OK   checkout $CHECKOUT at pin $PIN_COMMIT, clean"
  else echo "FAIL checkout $CHECKOUT is $head (dirty: ${dirty:-no}), pin is $PIN_COMMIT"; ok=1; fi
  if [[ -x "$(bin)" ]]; then
    version="$("$(bin)" --version 2>&1 || true)"
    if [[ "$version" == "telar $PIN_VERSION" ]]; then echo "OK   binary $(bin) reports $version"
    else echo "FAIL binary reports '$version', pin wants 'telar $PIN_VERSION'"; ok=1; fi
    if [[ "$(bin)" -nt "$CHECKOUT/Cargo.lock" ]]; then echo "OK   binary newer than the checkout's Cargo.lock"
    else echo "FAIL binary older than the checkout; rerun launch"; ok=1; fi
  else echo "FAIL no binary at $(bin)"; ok=1; fi
  if [[ -d node_modules/effect ]]; then echo "OK   node_modules installed"; else echo "FAIL node_modules missing"; ok=1; fi
  if [[ -z "${TELAR_BIN:-}" ]]; then echo "OK   TELAR_BIN unset"; else echo "FAIL TELAR_BIN set"; ok=1; fi
  if [[ -z "${TELAR_CHECKOUT:-}" ]]; then echo "OK   TELAR_CHECKOUT unset"; else echo "FAIL TELAR_CHECKOUT set"; ok=1; fi
  echo "INFO run $(run_id), evidence $(evidence)"
  return "$ok"
}

gen() {
  rm -rf "$STATE/scenarios"
  node "$HERE/gen.ts" "$STATE/scenarios" "$@" | tee "$(evidence)/gen.txt"
  ls "$STATE/scenarios"/*/*.scenario.json
}

drive_one() {
  local file="$1" name trail out status plugin=()
  name="$(jq -r .id "$file" | tr '/' '-')"
  out="$(evidence)/$name"
  mkdir -p "$out"
  trail="$out/trail.sqlite"
  rm -f "$trail"
  cp "$file" "$out/scenario.json"
  # Attach the stdio guild plugin for a guild.config-check step, a guild.* computed check such as
  # guild.majority or guild.score, or hooks.send; replay never needs it.
  if jq -e '([.steps[].input.kind] | index("guild.config-check") != null)
      or ([(.spec | objects | .checks // {})[] | .evaluator // empty] | any(startswith("guild.")))
      or ((.spec | type) == "object" and .spec.hooks.send != null)' \
      "$file" >/dev/null; then
    plugin=(--plugin guild --exec node --arg scripts/guild-config-plugin.ts)
    if [[ "$(jq 'has("config") and .config != null' "$file")" == "true" ]]; then
      jq '.config' "$file" >"$out/config.json"
      if node --input-type=module -e 'import { readFileSync } from "node:fs"; import * as Result from "effect/Result"; import { admitGuildConfig } from "./modules/config/index.ts"; process.exit(Result.isSuccess(admitGuildConfig(JSON.parse(readFileSync(process.argv[1], "utf8")))) ? 0 : 1);' "$out/config.json"; then
        plugin+=(--arg --config --arg "$out/config.json")
      fi
    fi
    plugin+=(--)
  fi
  {
    echo "\$ telar check scenario $file" && "$(bin)" check scenario "$file" &&
      echo "\$ telar scenario run --trail $trail ${plugin[*]+${plugin[*]}} $file" &&
      "$(bin)" scenario run --trail "$trail" ${plugin[@]+"${plugin[@]}"} "$file" &&
      echo "\$ telar scenario replay $trail" && "$(bin)" scenario replay "$trail"
  } >"$out/transcript.txt" 2>&1 && status=0 || status=$?
  sqlite3 -json "$trail" \
    "select seq, kind, case_id, source, method, payload from facts order by seq" 2>/dev/null \
    | jq -c '.[] | .payload |= fromjson' >"$out/facts.jsonl" || true
  jq -r '.kind' "$out/facts.jsonl" 2>/dev/null | sort | uniq -c | sort -rn >"$out/fact-kinds.txt" || true
  cat "$out/transcript.txt"
  echo "evidence: $out (exit $status)"
  return "$status"
}

drive() {
  [[ $# -gt 0 ]] || die "drive needs scenario files"
  local rc=0 f
  for f in "$@"; do drive_one "$f" || rc=1; done
  return "$rc"
}

gate() {
  local out rc=0
  out="$(evidence)/gate.txt"
  node scripts/run-scenarios.ts --report .telar/run-report.json --require-milestone B 2>&1 | tee "$out" || rc=1
  echo "evidence: $out (exit $rc)"
  return "$rc"
}

cleanup() {
  rm -rf "$STATE/scenarios"
  if [[ "${1:-}" == "--checkout" && -f "$STATE/created-checkout" ]]; then
    git -C "$(cat "$STATE/created-checkout")" worktree remove --force "$CHECKOUT"
    echo "removed checkout $CHECKOUT"
  fi
  local ev; ev="$(evidence 2>/dev/null || true)"
  rm -rf "$STATE"
  echo "cleaned; evidence kept at ${ev:-$EVIDENCE_ROOT}"
}

cmd="${1:-}"; shift || true
case "$cmd" in
  launch | doctor | gen | drive | gate | cleanup) "$cmd" "$@" ;;
  evidence) evidence ;;
  *) die "usage: verify.sh launch | doctor | evidence | gen [team-config.json] | drive <scenario.json>... | gate | cleanup [--checkout]" ;;
esac
