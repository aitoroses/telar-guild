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
  GITHUB_STEP_SUMMARY="" FAIL="$2" bash "$work/scripts/explore.sh" 3 "$1" >"$work/out" || code=$?
  [[ $code == "$3" && $(<"$work/calls") == "$4" ]]
}
proof scenarios "" 0 $'check\ntest'
proof explore "" 0 $'check\nexplore --depth 3'
proof installation "" 0 $'check\ntest\nexplore --depth 3'
proof installation check 7 check
proof installation test 7 $'check\ntest'
proof installation explore 7 $'check\ntest\nexplore --depth 3'
echo "installation: one check per invocation, separate suites, depth and failures verified"
