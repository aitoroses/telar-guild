#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

commit=$(jq -r '.commit' telar-pin.json)
repo=$(jq -r '.repo' telar-pin.json)
stamp=node_modules/telar/.telar-pin

if [[ -f $stamp && $(cat "$stamp") == "$commit" ]]; then
    exit 0
fi

checkout=${TELAR_CHECKOUT:-.telar/pins/$commit}
if [[ ! -d $checkout ]]; then
    mkdir -p .telar/pins
    staging=$(mktemp -d .telar/pins/.fetch-XXXXXX)
    fetched=0
    if [[ -d ../telar ]]; then
        if git -C "$staging" init -q \
            && git -C "$staging" fetch -q --depth 1 "../telar" "$commit" 2>/dev/null \
            && git -C "$staging" -c advice.detachedHead=false checkout -q --detach FETCH_HEAD; then
            fetched=1
        fi
    fi
    if (( fetched == 0 )); then
        rm -rf "$staging"
        staging=$(mktemp -d .telar/pins/.fetch-XXXXXX)
        git -C "$staging" init -q
        git -C "$staging" fetch -q --depth 1 "https://github.com/${repo}.git" "$commit"
        git -C "$staging" -c advice.detachedHead=false checkout -q --detach FETCH_HEAD
    fi
    if ! mv "$staging" "$checkout" 2>/dev/null; then
        rm -rf "$staging"
    fi
fi

pkg_dir="$(cd "$checkout/packages/telar" && pwd)"
out_dir="$(pwd)/node_modules/telar"
tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT
tmp_cfg="${tmp_dir}/tsconfig.json"
cat > "$tmp_cfg" <<EOF
{
  "extends": "${pkg_dir}/tsconfig.build.json",
  "compilerOptions": {
    "rootDir": "${pkg_dir}/src",
    "outDir": "${out_dir}/dist"
  },
  "include": ["${pkg_dir}/src/**/*.ts"]
}
EOF

rm -rf "$out_dir"
mkdir -p "$out_dir"
pnpm exec tsc -p "$tmp_cfg"
cp "${pkg_dir}/package.json" "${out_dir}/package.json"
printf '%s\n' "$commit" > "$stamp"
