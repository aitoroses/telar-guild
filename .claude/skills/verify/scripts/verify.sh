#!/usr/bin/env bash
# Drives telar-guild through the pinned telar binary. Run from the guild checkout root.
# Usage: verify.sh launch | doctor | evidence | admit [team-config.json] | gate | cleanup
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
STATE="$ROOT/.telar/verify"
EVIDENCE_ROOT="${GUILD_VERIFY_EVIDENCE:-$HOME/.local/state/guild-verify}"
PIN_TAG="$(jq -r .tag telar-pin.json)"
PIN_VERSION="$(jq -r .version telar-pin.json)"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

die() { echo "FAIL $*" >&2; exit 1; }
run_id() { cat "$STATE/run-id" 2>/dev/null || die "no run; run launch first"; }
evidence() { echo "$EVIDENCE_ROOT/$(run_id)"; }
bin() { cat "$STATE/telar-bin" 2>/dev/null || die "no binary; run launch first"; }

launch() {
  [[ -z "${TELAR_BIN:-}" ]] || die "unset TELAR_BIN; verify runs the verified release binary"
  mkdir -p "$STATE"
  [[ -d node_modules ]] || pnpm install --frozen-lockfile
  node --input-type=module -e \
    'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);' \
    >"$STATE/telar-bin"
  [[ -f "$STATE/run-id" ]] || echo "$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)" >"$STATE/run-id"
  mkdir -p "$(evidence)"
  echo "READY bin=$(bin) pin=$PIN_TAG evidence=$(evidence)"
}

doctor() {
  local ok=0 version
  if [[ -x "$(bin)" ]]; then
    version="$("$(bin)" --version 2>&1 || true)"
    if [[ "$version" == "telar $PIN_VERSION" ]]; then echo "OK   binary $(bin) reports $version"
    else echo "FAIL binary reports '$version', pin wants 'telar $PIN_VERSION'"; ok=1; fi
    if [[ "$(shasum -a 256 "$(bin)" | cut -d' ' -f1)" == "$(cat "$(dirname "$(bin)")/telar.sha256" 2>/dev/null)" ]]; then
      echo "OK   binary unchanged since it was verified"
    else echo "FAIL binary changed since it was verified; delete $(dirname "$(bin)") and rerun launch"; ok=1; fi
  else echo "FAIL no binary at $(bin)"; ok=1; fi
  if [[ -d node_modules/effect ]]; then echo "OK   node_modules installed"; else echo "FAIL node_modules missing"; ok=1; fi
  if [[ -z "${TELAR_BIN:-}" ]]; then echo "OK   TELAR_BIN unset"; else echo "FAIL TELAR_BIN set"; ok=1; fi
  echo "INFO run $(run_id), evidence $(evidence)"
  return "$ok"
}

admit() {
  node "$HERE/admit.ts" "$@" | tee "$(evidence)/admit.txt"
}

gate() {
  local out rc=0
  out="$(evidence)/gate.txt"
  {
    just test-ci scenarios &&
      pnpm exec vitest run --project modules modules/scenarios/tests/stories.test.ts
  } 2>&1 | tee "$out" || rc=1
  echo "evidence: $out (exit $rc)"
  return "$rc"
}

cleanup() {
  local ev; ev="$(evidence 2>/dev/null || true)"
  rm -rf "$STATE"
  echo "cleaned; evidence kept at ${ev:-$EVIDENCE_ROOT}"
}

cmd="${1:-}"; shift || true
case "$cmd" in
  launch | doctor | admit | gate | cleanup) "$cmd" "$@" ;;
  evidence) evidence ;;
  *) die "usage: verify.sh launch | doctor | evidence | admit [team-config.json] | gate | cleanup" ;;
esac
