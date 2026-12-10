#!/usr/bin/env bash
# Negative test for check-pin-workflow-guard.sh: proves it catches workflow-modifying code.
set -uo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

echo "test-pin-workflow-guard: testing negative cases..."

# Test 1: sed writing to workflow file
cat > "$tmp_dir/bump-telar-pin.sh" <<'EOF'
#!/usr/bin/env bash
sed -E "s#(uses: repo/.github/workflows/release-pr.yml@)[0-9a-f]{40}#\1$commit#" .github/workflows/release.yml > /tmp/release.yml
cp /tmp/release.yml .github/workflows/release.yml
EOF

output=$(bash scripts/check-pin-workflow-guard.sh "$tmp_dir/bump-telar-pin.sh" /dev/null 2>&1)
exit_code=$?
if [ "$exit_code" -eq 1 ] && echo "$output" | grep -q "references .github/workflows in a write position"; then
  echo "PASS: detected sed write to .github/workflows/release.yml"
else
  echo "FAIL: did not detect sed write to workflow file (exit=$exit_code)" >&2
  exit 1
fi

# Test 2: cp writing to workflow file
cat > "$tmp_dir/bump-telar-pin.sh" <<'EOF'
#!/usr/bin/env bash
cp /tmp/release.yml .github/workflows/release.yml
EOF

output=$(bash scripts/check-pin-workflow-guard.sh "$tmp_dir/bump-telar-pin.sh" /dev/null 2>&1)
exit_code=$?
if [ "$exit_code" -eq 1 ] && echo "$output" | grep -q "references .github/workflows in a write position"; then
  echo "PASS: detected cp write to .github/workflows/release.yml"
else
  echo "FAIL: did not detect cp write to workflow file (exit=$exit_code)" >&2
  exit 1
fi

# Test 3: Workflow file with git commit to workflows should fail
cat > "$tmp_dir/telar-pin.yml" <<'EOF'
name: test
on: push
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - run: git commit -am "update" .github/workflows/release.yml
EOF

output=$(bash scripts/check-pin-workflow-guard.sh /dev/null "$tmp_dir/telar-pin.yml" 2>&1)
exit_code=$?
if [ "$exit_code" -eq 1 ] && echo "$output" | grep -q "references .github/workflows in a git operation"; then
  echo "PASS: detected git commit to workflow file"
else
  echo "FAIL: did not detect git commit to workflow file (exit=$exit_code)" >&2
  exit 1
fi

# Test 4: Valid usage should pass
if bash scripts/check-pin-workflow-guard.sh >/dev/null 2>&1; then
  echo "PASS: valid script and workflow pass the guard check"
else
  echo "FAIL: valid files failed the guard check" >&2
  exit 1
fi

echo "test-pin-workflow-guard: all tests passed"
