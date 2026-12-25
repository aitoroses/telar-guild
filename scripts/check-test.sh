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
cp scripts/explore.sh scripts/explore-check.ts "$work/scripts/"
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
if [[ $1 == explore ]]; then cat ../explore.out; exit "${EXPLORE_CODE:-0}"; fi
STUB
chmod +x "$work/test bin"
printf 'export default { name: "guild" };\n' >"$work/installation/telar.config.ts"
cat >"$work/installation/installation.mjs" <<'STUB'
let pending;
export function call({ args }) {
  if (process.env.INVENTORY_EXIT) process.exitCode = 23;
  if (process.env.INVENTORY === "error") return { type: "error", id: "x", code: "BOOM", message: "no inventory" };
  if (args.stream) pending = JSON.parse(process.env.INVENTORY).map((id) => ({ done: false, test: { scenario: { id: id.replace(/^!/, "") }, ...(id.startsWith("!") ? { failsWith: "x" } : {}) } }));
  if (process.env.INVENTORY_CUT && pending.length === 1) throw new Error("stream cut");
  return { type: "answer", id: "x", value: pending.shift() ?? { done: true } };
}
STUB
rep() { printf '{"format":"telar.explore.v1","scenario":"%s","depth":3,"roots":%s,"worlds":%s,"budgetHit":%s,"violations":%s}\n' "$1" "${2:-2}" "${3:-5}" "${4:-false}" "${5:-[]}"; }
skip() { printf 'SKIPPED test %s (%s): must fail\n' "$1" "$2"; }
sound() { { rep a; rep b; skip 2 c; } >"$work/explore.out"; }
inv='["a","b","!c"]'

proof() {
  local code=0
  : >"$work/calls"
  sound
  INVENTORY=$inv GITHUB_STEP_SUMMARY="" FAIL="$2" bash "$work/scripts/explore.sh" 3 "$1" >"$work/out" 2>/dev/null || code=$?
  [[ $code == "$3" && $(<"$work/calls") == "$4" ]]
}
proof scenarios "" 0 $'check\ntest'
proof explore "" 0 $'check\nexplore --depth 3'
proof installation "" 0 $'check\ntest\nexplore --depth 3'
proof installation check 7 check
proof installation test 7 $'check\ntest'
proof installation explore 7 $'check\ntest\nexplore --depth 3'
echo "installation: one check per invocation, separate suites, depth and failures verified"

verdict() {
  local want=$1 inventory=$2 producer=${3:-0} code=0
  rm -f "$work/summary"
  GITHUB_STEP_SUMMARY="$work/summary" INVENTORY="$inventory" EXPLORE_CODE="$producer" INVENTORY_CUT="${CUT:-}" INVENTORY_EXIT="${EXIT:-}" \
    bash "$work/scripts/explore.sh" 3 explore >"$work/out" 2>"$work/err" || code=$?
  [[ $code == "$want" ]]
  if [[ $want != 0 ]]; then
    grep -q 'incomplete or unverifiable' "$work/err"
    ! grep -q 'explore depth' "$work/out"
    [[ ! -e "$work/summary" ]]
  fi
}
{ rep a 2 5; rep a 1 1 true; skip 2 b; rep a 0 0 false '[{"kind":"bad"}]'; } >"$work/explore.out"
verdict 0 '["a","a","!b","a"]'
line="explore depth 3: 0 s, 3 scenarios, 3 roots, 6 worlds, 1 violations, 1 budget hits"
[[ $(<"$work/out") == "$line"$'\n''{"scenario":"a","kind":"bad"}' && $(<"$work/summary") == "$line" ]]
sound; verdict 0 "$inv"
sound; verdict 1 '["a","b","!c","d"]'
sound; verdict 1 '["a","b"]'
sound; verdict 1 '["a","!b","c"]'
sound; verdict 1 '["a","b","c"]'
sound; verdict 1 '[]'
sound; verdict 1 error
sound; CUT=1 verdict 1 "$inv"
sound; EXIT=1 verdict 1 "$inv"
sound; EXIT=1 verdict 5 "$inv" 5
{ rep a 2 5 false '[null]'; rep b; skip 2 c; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a 2 5 false '[null]'; rep b; skip 2 c; } >"$work/explore.out"; verdict 6 "$inv" 6
sound
mkdir "$work/summary-dir"
for producer in 0 7; do
  code=0
  INVENTORY=$inv EXPLORE_CODE=$producer GITHUB_STEP_SUMMARY="$work/summary-dir" bash "$work/scripts/explore.sh" 3 explore >"$work/out" 2>"$work/err" || code=$?
  [[ $code == $((producer == 0 ? 1 : producer)) ]]
  grep -q 'could not write the job summary' "$work/err"
done
{ rep a; rep a; skip 2 c; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; rep b; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; rep b; skip 2 d; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; rep b; skip 1 c; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; rep b; skip 2 c; skip 2 c; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; skip 2 c; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; rep b; skip 2 c; rep z; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; rep b; skip 2 c; printf '{"format":"telar.explore.v1","scen'; } >"$work/explore.out"; verdict 1 "$inv"
: >"$work/explore.out"; verdict 1 "$inv"
sound; sed -i 's/explore.v1/explore.v2/' "$work/explore.out"; verdict 1 "$inv"
sound; sed -i 's/"depth":3/"depth":2/' "$work/explore.out"; verdict 1 "$inv"
{ rep a 1.5; rep b; skip 2 c; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a; rep b 2 5 yes; skip 2 c; } >"$work/explore.out"; verdict 1 "$inv"
{ rep a 2 5 false '[{"kind":"bad"}]'; rep b; skip 2 c; } >"$work/explore.out"
code=0
INVENTORY=$inv EXPLORE_CODE=4 GITHUB_STEP_SUMMARY="" bash "$work/scripts/explore.sh" 3 explore >"$work/out" 2>"$work/err" || code=$?
[[ $code == 4 && $(tail -1 "$work/out") == '{"scenario":"a","kind":"bad"}' ]]
echo "explore summary: valid streams keep their output; truncation, absence, substitution, forged skips and unverifiable inventory fail"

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
