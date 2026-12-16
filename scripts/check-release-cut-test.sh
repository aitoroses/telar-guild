#!/usr/bin/env bash
set -euo pipefail

check="$PWD/scripts/check-release-cut.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
unset CI GITHUB_ACTIONS
mkdir -p src/scripts src/.github/workflows
touch telar-pin.json src/.github/workflows/{ci,release,release-pr}.yml
cat >src/scripts/release-cut-test.sh <<'SUITE'
echo ran >> calls
test ! -e fail
SUITE

touch fail
if bash "$check" src; then exit 1; fi
rm fail
bash "$check" src
bash "$check" src
[[ $(wc -l <calls) -eq 2 ]]
for input in telar-pin.json src/.github/workflows/*.yml src/scripts/release-cut-test.sh; do
  echo >>"$input"
  bash "$check" src
done
[[ $(wc -l <calls) -eq 7 ]]
CI=true bash "$check" src
[[ $(wc -l <calls) -eq 8 ]]
echo "release proof: failures, reuse, changed inputs and clean CI verified"
