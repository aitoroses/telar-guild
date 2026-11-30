#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

pin_file=${TELAR_PIN_FILE:-telar-pin.json}
pkg_file=${PACKAGE_JSON_FILE:-package.json}
lock_file=${PNPM_LOCK_FILE:-pnpm-lock.yaml}
vendor_dir=${VENDOR_DIR:-vendor}

failed=0
reject() {
    printf 'telar-pin: %s\n' "$1" >&2
    failed=1
}

commit=$(jq -r '.commit // empty' "$pin_file")
version=$(jq -r '.version // empty' "$pin_file")
if [[ ! $commit =~ ^[0-9a-f]{40}$ ]]; then
    reject "$pin_file commit must be a 40-char hex SHA (got '${commit}')"
fi
if [[ -z $version ]]; then
    reject "$pin_file version is missing"
fi

short=${commit:0:7}
expected_tarball="${vendor_dir}/telar-spec-${short}.tgz"
expected_spec="file:${expected_tarball}"

dep=$(jq -r '.dependencies.telar // empty' "$pkg_file")
if [[ $dep != "$expected_spec" ]]; then
    reject "$pkg_file dependencies.telar is '${dep}' (expected '${expected_spec}' to match $pin_file ${commit})"
fi

if [[ ! -f $expected_tarball ]]; then
    reject "Missing vendored tarball ${expected_tarball} matching $pin_file ${commit}"
else
    tar_pkg=$(tar -xOzf "$expected_tarball" package/package.json 2>/dev/null || true)
    if [[ -z $tar_pkg ]]; then
        reject "Could not read package/package.json from ${expected_tarball}"
    else
        tar_name=$(jq -r '.name // empty' <<< "$tar_pkg")
        tar_ver=$(jq -r '.version // empty' <<< "$tar_pkg")
        has_spec=$(jq -r '.exports["./spec"] != null' <<< "$tar_pkg")
        has_std=$(jq -r '.exports["./std"] != null' <<< "$tar_pkg")
        has_scenario=$(jq -r '.exports["./scenario"] != null' <<< "$tar_pkg")
        if [[ $tar_name != "telar" ]]; then
            reject "${expected_tarball} package name is '${tar_name}' (expected 'telar')"
        fi
        if [[ $tar_ver != "$version" ]]; then
            reject "${expected_tarball} version is '${tar_ver}' (expected '${version}' from $pin_file)"
        fi
        if [[ $has_spec != "true" || $has_std != "true" || $has_scenario != "true" ]]; then
            reject "${expected_tarball} must export ./spec, ./std, and ./scenario"
        fi
    fi
fi

shopt -s nullglob
tarballs=("${vendor_dir}"/telar*.tgz)
shopt -u nullglob
for tb in "${tarballs[@]}"; do
    if [[ $tb != "$expected_tarball" ]]; then
        reject "Stale telar tarball present: ${tb} (only ${expected_tarball} allowed)"
    fi
done

if [[ -f $lock_file ]]; then
    if ! grep -Fq "file:${expected_tarball}" "$lock_file"; then
        reject "$lock_file does not reference file:${expected_tarball}"
    fi
    stale_lock=$(grep -oE 'vendor/telar[^[:space:])'\''"]+\.tgz' "$lock_file" | sort -u | grep -Fv "$expected_tarball" || true)
    if [[ -n $stale_lock ]]; then
        reject "$lock_file references stale telar tarball(s): ${stale_lock}"
    fi
fi

(( failed == 0 )) || exit 1
printf 'telar-pin: %s (%s) matches %s\n' "$commit" "$version" "$expected_tarball"
