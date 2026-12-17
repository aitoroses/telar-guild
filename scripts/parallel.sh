# Sourced by lint, hygiene and the full local test run. Keep parallel output grouped by command.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pids=()
labels=()

run_bg() {
  local idx="${#pids[@]}"
  labels+=("$1")
  shift
  (
    SECONDS=0
    code=0
    "$@" || code=$?
    echo "$SECONDS" >"$tmp/$idx.seconds"
    exit "$code"
  ) >"$tmp/$idx.out" 2>"$tmp/$idx.err" &
  pids+=("$!")
}

wait_all() {
  local idx code failed=0 longest=0 slowest='' duration
  if ((${#pids[@]} == 0)); then return 0; fi
  for idx in "${!pids[@]}"; do
    code=0
    wait "${pids[$idx]}" || code=$?
    if ((code != 0)); then
      echo "${labels[$idx]} failed" >&2
      if ((failed == 0)); then failed=$code; fi
    fi
    duration=0
    if [[ -s "$tmp/$idx.seconds" ]]; then duration=$(<"$tmp/$idx.seconds"); fi
    if ((duration > longest)); then
      longest=$duration
      slowest=${labels[$idx]}
    fi
    cat "$tmp/$idx.out"
    cat "$tmp/$idx.err" >&2
  done
  if ((longest > 0)); then echo "[parallel] longest check was $slowest (${longest}s)" >&2; fi
  return "$failed"
}
