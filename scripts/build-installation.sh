#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo_root"

if (( $# > 1 )) || [[ $# == 1 && ${1:-} != "--check" && ${1:-} != "--checked-bin" ]]; then
    printf 'usage: bash scripts/build-installation.sh [--check|--checked-bin]\n' >&2
    exit 2
fi

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT

quiet() {
    local code=0
    "$@" >"$tmp_dir/output" || code=$?
    if ((code != 0)); then
        cat "$tmp_dir/output" >&2
        return "$code"
    fi
}

mkdir "$tmp_dir/install"
node scripts/build-installation.ts --bundle > "$tmp_dir/bundle.json"
telar_bin=$(jq -er .binPath "$tmp_dir/bundle.json")
jq -ej .source "$tmp_dir/bundle.json" > "$tmp_dir/install/installation.mjs"
jq -ej .declarations "$tmp_dir/bundle.json" > "$tmp_dir/install/installation.d.mts"

if [[ $# == 1 ]]; then
    for file in installation.mjs installation.d.mts; do
        if ! cmp -s "$tmp_dir/install/$file" "installation/$file"; then
            printf 'installation/%s is stale; rebuild with: bash scripts/build-installation.sh\n' "$file" >&2
            exit 1
        fi
    done
    mkdir -p "$tmp_dir/dist"
    quiet "$telar_bin" build installation/installation.mjs installation/installation.d.mts --out "$tmp_dir/dist"
    test "$(jq -r .name "$tmp_dir/dist/guild.telar.json")" = guild
    if [[ $1 == --checked-bin ]]; then printf '%s\n' "$telar_bin"; fi
    exit 0
fi

mkdir -p "$tmp_dir/home"
cp installation/telar.config.ts "$tmp_dir/install/telar.config.ts"
(cd "$tmp_dir/install" && quiet env -i PATH="/usr/bin:/bin" HOME="$tmp_dir/home" "$telar_bin" update)
(cd "$tmp_dir/install" && quiet env -i PATH="/usr/bin:/bin" HOME="$tmp_dir/home" "$telar_bin" check)
cp "$tmp_dir/install/"{installation.mjs,installation.d.mts,telar.lock} installation/
chmod 644 installation/telar.lock
