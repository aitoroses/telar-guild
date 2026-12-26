#!/usr/bin/env bash
set -euo pipefail
source scripts/check.sh

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf '%s\n' '#!/usr/bin/env bash' >"$work/just"
cat >>"$work/just" <<'STUB'
echo "ran $*"
if [[ $1 == test ]]; then exit 7; fi
STUB
chmod +x "$work/just"
export PATH="$work:$PATH"
code=0
bash scripts/check.sh --local lint test hygiene >"$work/out" 2>"$work/err" || code=$?
[[ $code == 7 && $(<"$work/out") == $'ran lint\nran test' ]]
grep -q 'just check took' "$work/err"
if grep -q 'Optimization required' "$work/err"; then exit 1; fi

code=0
bash scripts/check.sh test --all >"$work/out" 2>"$work/err" || code=$?
[[ $code == 7 && $(<"$work/out") == 'ran test --all' ]]

read() {
  case $SECONDS in
    0) next="just lint"; SECONDS=31 ;;
    31) next="just test --all"; SECONDS=62 ;;
    *) return 1 ;;
  esac
}
GITHUB_ACTIONS=true monitor_check 'just check' </dev/null 2>"$work/notice"
grep -q '^::notice title=Optimization required::just check reached 60s.*Every edit waits.*time just test --all' "$work/notice"
grep -Fq 'See docs/how-to/diagnose-a-slow-check.md.' "$work/notice"
test -s docs/how-to/diagnose-a-slow-check.md
[[ $(wc -l <"$work/notice") -eq 1 ]]
echo "check feedback: cumulative notice, exact flags, short run and exit status verified"

mkdir "$work/scripts" "$work/installation"
cp scripts/explore.sh "$work/scripts/"
cat >"$work/scripts/build-installation.sh" <<'STUB'
[[ $1 == --checked-bin ]] || exit 2
echo check >>"$PWD/calls"
if [[ $FAIL == check ]]; then exit 7; fi
echo "$PWD/test bin"
STUB
cat >"$work/test bin" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>../calls
if [[ $FAIL == "$1" ]]; then exit 7; fi
STUB
chmod +x "$work/test bin"

proof() {
  local code=0
  : >"$work/calls"
  env -u CI -u GITHUB_ACTIONS ${ACTIONS:+CI=true GITHUB_ACTIONS=true} GITHUB_STEP_SUMMARY="" FAIL="$2" bash "$work/scripts/explore.sh" 3 "$1" >"$work/out" 2>"$work/err" || code=$?
  [[ $code == "$3" && $(<"$work/calls") == "$4" && $(grep -c '^installation ' "$work/err" || true) == "${5:-0}" ]]
}
proof scenarios "" 0 $'check\ntest'
proof explore "" 0 $'check\nexplore --depth 3'
proof installation "" 0 $'check\ntest\nexplore --depth 3' 2
grep -q '^installation preparation: [0-9]* s$' "$work/err"
grep -q '^installation scenarios: [0-9]* s$' "$work/err"
proof installation check 7 check 1
proof installation test 7 $'check\ntest' 2
proof installation explore 7 $'check\ntest\nexplore --depth 3' 2
ACTIONS=1 proof installation "" 0 $'check\ntest\nexplore --depth 3'
echo "installation: one check per invocation, separate suites, depth and failures verified"

cp scripts/build-installation.sh "$work/scripts/"
cat >"$work/node" <<'STUB'
#!/usr/bin/env bash
[[ $* == 'scripts/build-installation.ts --bundle' ]] || exit 2
jq -cn --arg bin "$PWD/test bin" '{binPath:$bin, source:"module", declarations:"types"}'
STUB
chmod +x "$work/node"
printf module >"$work/installation/installation.mjs"
printf types >"$work/installation/installation.d.mts"
cat >"$work/test bin" <<'STUB'
#!/usr/bin/env bash
[[ $1 == build && $4 == --out ]] || exit 2
if [[ $FAIL == build ]]; then
  echo 'BUILD_SDK: rebuild with the pinned SDK'
  exit 7
fi
echo 'built guild'
echo '{"name":"guild"}' >"$5/guild.telar.json"
STUB
code=0
FAIL=build bash "$work/scripts/build-installation.sh" --checked-bin >"$work/out" 2>"$work/err" || code=$?
[[ $code == 7 && ! -s "$work/out" && $(<"$work/err") == 'BUILD_SDK: rebuild with the pinned SDK' ]]
[[ $(FAIL="" bash "$work/scripts/build-installation.sh" --checked-bin) == "$work/test bin" ]]
echo "installation: build failures on stderr, binary path alone on stdout verified"

cp scripts/test.sh scripts/parallel.sh "$work/scripts/"
cat >"$work/just" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"$PWD/calls"
[[ $* == 'test-ci installation' ]] || exit 2
if [[ $FAIL == installation ]]; then exit 7; fi
STUB
cat >"$work/pnpm" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"$PWD/calls"
if [[ $FAIL == vitest ]]; then exit 8; fi
STUB
chmod +x "$work/pnpm"
full_suite() {
  : >"$work/calls"
  local code=0
  GUILD_TEST_CHANGED=. FAIL="$1" bash "$work/scripts/test.sh" --all >"$work/out" 2>"$work/err" || code=$?
  if [[ -n "$1" ]]; then grep -Fxq "$1 failed" "$work/err" || return 1; fi
  [[ $code == "$2" && $(LC_ALL=C sort "$work/calls") == "$3" ]]
}
both=$'exec vitest run --project modules --project repo\ntest-ci installation'
full_suite installation 7 "$both"
full_suite vitest 8 "$both"
full_suite "" 0 "$both"
echo "full suite: installation and both Vitest projects in parallel and exit codes verified"
