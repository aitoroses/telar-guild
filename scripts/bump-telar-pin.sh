#!/usr/bin/env bash
# Pins the latest telar release once its assets verify: sha256 and the build attestation at the tag commit.
# Moves release.yml's call of telar's shared release workflow to the same tag commit.
# Usage: bash scripts/bump-telar-pin.sh [--dry-run]
# Prints the pinned tag on its last line, or nothing new when telar has no newer verified release yet.
# --dry-run verifies and prints the new pin and its diff, and writes nothing.
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

dry_run=false
case "${1:-}" in
    "") ;;
    --dry-run) dry_run=true ;;
    *)
        printf 'usage: bash scripts/bump-telar-pin.sh [--dry-run]\n' >&2
        exit 2
        ;;
esac

signer=aitoroses/telar/.github/workflows/release.yml
repo=${signer%%/.github/*}
current=$(jq -r .tag telar-pin.json)
tag=$(gh release view --repo "$repo" --json tagName --jq .tagName)
version=${tag#v}

if [[ $tag == "$current" || $(printf '%s\n%s\n' "$current" "$tag" | sort -V | tail -n 1) != "$tag" ]]; then
    printf 'telar-pin.json pins %s; the latest telar release %s is not newer\n' "$current" "$tag"
    exit 0
fi

assets=$(gh release view "$tag" --repo "$repo" --json assets --jq '.assets[].name')
targets=$(jq -r '.assets | keys_unsorted[]' telar-pin.json)
for target in $targets; do
    if ! grep -qxF "telar-$target.tar.gz" <<<"$assets"; then
        printf 'telar %s has no telar-%s.tar.gz yet; the next run retries\n' "$tag" "$target"
        exit 0
    fi
done
if [[ $(npm view "@aitoroses/telar@$version" version 2>/dev/null) != "$version" ]]; then
    printf 'npm has no @aitoroses/telar@%s yet; the next run retries\n' "$version"
    exit 0
fi

commit=$(gh api "repos/$repo/commits/$tag" --jq .sha)
tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT
pin=$(jq -n --arg repo "$repo" --arg version "$version" --arg tag "$tag" --arg commit "$commit" \
    '{repo: $repo, version: $version, tag: $tag, commit: $commit, assets: {}}')
for target in $targets; do
    asset="telar-$target.tar.gz"
    gh release download "$tag" --repo "$repo" --pattern "$asset" --dir "$tmp_dir"
    gh attestation verify "$tmp_dir/$asset" --repo "$repo" --source-digest "$commit" \
        --signer-workflow "$signer" --deny-self-hosted-runners > /dev/null
    sha256=$(shasum -a 256 "$tmp_dir/$asset" | cut -d ' ' -f 1)
    pin=$(jq --arg target "$target" --arg sha256 "$sha256" '.assets[$target] = $sha256' <<<"$pin")
done

printf '%s\n' "$pin" > "$tmp_dir/telar-pin.json"
release=.github/workflows/release.yml
sed -E "s#(uses: $repo/\.github/workflows/release-pr\.yml@)[0-9a-f]{40}#\1$commit#" "$release" > "$tmp_dir/release.yml"
if [[ $dry_run == true ]]; then
    diff -u telar-pin.json "$tmp_dir/telar-pin.json" || true
    diff -u "$release" "$tmp_dir/release.yml" || true
    printf 'dry run: would pin telar %s and run pnpm add -D telar@npm:@aitoroses/telar@%s\n' "$version" "$version"
    exit 0
fi

cp "$tmp_dir/telar-pin.json" telar-pin.json
cp "$tmp_dir/release.yml" "$release"
pnpm add -D "telar@npm:@aitoroses/telar@$version"
bash scripts/build-installation.sh
printf '%s\n' "$tag"
