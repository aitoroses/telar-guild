# Inspect a pinned snapshot

Use this procedure for manual investigations that need a source copy. The [automated worker](../../docs/how-to/run-retro-and-garden.md#automate-investigations) reads selected Git objects without running repository code. For Retro, start with the closed cases and their evidence. Only prepare source when you need to verify a claim. For Garden, choose the repository named in the case. In both cases check that the repository belongs to the case's project.

## Export the source

Use a trusted local Git repository. Set `SOURCE` to its absolute path, `REVISION` to the full commit ID you want to measure and `ARCHIVE` to a new absolute file path in a private directory outside the checkout. Check that the selected commit contains no secrets. Run this in Bash.

```bash
(
  set -euo pipefail
  umask 077
  test "$(git -C "$SOURCE" rev-parse --verify --end-of-options "$REVISION^{commit}")" = "$REVISION"
  git -C "$SOURCE" ls-tree -r --full-tree "$REVISION" |
    awk '$1 != "100644" && $1 != "100755" { print "Only regular files are supported" > "/dev/stderr"; exit 1 }'
  set -C
  git -C "$SOURCE" archive --format=tar "$REVISION" > "$ARCHIVE"
)
```

This rejects symlinks and submodules. The snapshot excludes local changes, untracked files and Git metadata. Check whether archive attributes omitted or transformed any inputs your measurement needs.

## Inspect in isolation

Transfer only the archive you made above to a fresh disposable VM as read-only input. Disable networking and host integration, including shared directories, agent sockets and cloud metadata. Use an unprivileged user with no credentials, publication access or production data. If you cannot enforce this isolation, stop. The commands below only handle the temporary files and environment.

Set `ARCHIVE` to the absolute path inside the VM and `REVISION` to the same full commit ID. Choose one role and command before running the block in Bash.

- For `ROLE=retro`, use a trusted read-only tool such as `set -- wc -l README.md`. Never execute code from the repository. The write bits protect against mistakes. A file owner can change them.
- For `ROLE=gardener`, use `set --` followed by the command and its arguments. Measure the baseline and the proposed change on the same inputs in this disposable copy. Use only locally available dependencies.

```bash
(
  set -euo pipefail
  umask 077
  test "$#" -gt 0
  case "$ROLE" in
    retro|gardener) ;;
    *) exit 1 ;;
  esac
  test "$(git get-tar-commit-id < "$ARCHIVE")" = "$REVISION"
  scratch=$(mktemp -d)
  trap 'cd / && chmod -R u+w "$scratch" && rm -rf "$scratch"' EXIT
  mkdir "$scratch/home" "$scratch/tmp" "$scratch/work"
  cd "$scratch/work"
  tar -xf "$ARCHIVE"
  if [ "$ROLE" = retro ]; then chmod -R a-w .; fi
  env -i HOME="$scratch/home" TMPDIR="$scratch/tmp" PATH=/usr/bin:/bin "$@"
)
```

Record the project, repository, commit, method and redacted results. Keep only the evidence needed for your answer. Destroy the VM even on interruption and delete the exported archive. Send any change through the usual outcome process.
