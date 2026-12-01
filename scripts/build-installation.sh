#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

if [[ ${1:-} == "--check" ]]; then
    node scripts/build-installation.ts > "$tmp_dir/installation.mjs"
    node scripts/build-installation.ts declarations > "$tmp_dir/installation.d.mts"
    for file in installation.mjs installation.d.mts; do
        if ! cmp -s "$tmp_dir/$file" "installation/$file"; then
            printf 'installation/%s is stale; rebuild with: bash scripts/build-installation.sh\n' "$file" >&2
            exit 1
        fi
    done
    telar_bin=$(node --input-type=module -e 'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);')
    mkdir -p "$tmp_dir/dist"
    "$telar_bin" build installation/installation.mjs installation/installation.d.mts --out "$tmp_dir/dist" > /dev/null
    test "$(jq -r .name "$tmp_dir/dist/guild.telar.json")" = guild
    exit 0
fi

if (( $# > 0 )); then
    printf 'usage: bash scripts/build-installation.sh [--check]\n' >&2
    exit 2
fi

node scripts/build-installation.ts > installation/installation.mjs
node scripts/build-installation.ts declarations > installation/installation.d.mts

telar_bin=$(node --input-type=module -e 'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);')
mkdir -p "$tmp_dir/home" "$tmp_dir/install"
cp installation/installation.mjs "$tmp_dir/install/installation.mjs"
cp installation/installation.d.mts "$tmp_dir/install/installation.d.mts"
cp installation/telar.config.ts "$tmp_dir/install/telar.config.ts"
(cd "$tmp_dir/install" && env -i PATH="/usr/bin:/bin" HOME="$tmp_dir/home" "$telar_bin" update > /dev/null)
(cd "$tmp_dir/install" && env -i PATH="/usr/bin:/bin" HOME="$tmp_dir/home" "$telar_bin" check > /dev/null)
cp "$tmp_dir/install/telar.lock" installation/telar.lock
chmod 644 installation/telar.lock
