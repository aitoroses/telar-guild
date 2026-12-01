#!/usr/bin/env bash
set -euo pipefail

for adr in docs/adr/*.md; do
    if [[ ! -s "$adr" ]]; then
        printf '%s: expected an ADR with a ## Status section\n' "$adr" >&2
        exit 1
    fi
done

awk '
function reject(message) {
    print current ": " message
    failed = 1
}
function check_status() {
    if (statuses != 1 || status !~ /^(Accepted|Amended|Superseded)$/) {
        reject("expected one ## Status with Accepted, Amended, or Superseded")
    }
    if (status == "Amended" && markers == 0) {
        reject("Amended status needs an ## Amended or ## Superseded section")
    }
    if (status == "Superseded" && !superseded) {
        reject("Superseded status needs an ## Superseded section")
    }
    if (status == "Accepted" && markers > 0) {
        reject("a successor section needs Amended or Superseded status")
    }
}
function check_section() {
    if ((section == "Amended" || section == "Superseded") && !successors) {
        reject("## " section " needs a Successor: [ADR NNNN](NNNN-name.md) link")
    }
}
BEGIN {
    for (i = 1; i < ARGC; i++) known[ARGV[i]] = 1
}
FNR == 1 {
    if (NR > 1) {
        check_section()
        check_status()
    }
    current = FILENAME
    status = section = ""
    statuses = superseded = markers = successors = 0
}
/^## / {
    check_section()
    section = substr($0, 4)
    successors = 0
    if (section == "Status") statuses++
    if (section == "Amended" || section == "Superseded") markers++
    if (section == "Superseded") superseded = 1
    next
}
section == "Status" && NF && status == "" { status = $0 }
(section == "Amended" || section == "Superseded") && /^Successor: / {
    successors++
    if ($0 !~ /^Successor: \[ADR [0-9][0-9][0-9][0-9]\]\([0-9][0-9][0-9][0-9]-[a-z0-9-]+\.md\)\.?$/) {
        reject("use Successor: [ADR NNNN](NNNN-name.md)")
        next
    }
    target = $0
    sub(/^.*\]\(/, "", target)
    sub(/\)\.?$/, "", target)
    if (!("docs/adr/" target in known) || "docs/adr/" target == FILENAME) {
        reject("successor must name another existing ADR: " target)
    }
    if (substr($0, 17, 4) != substr(target, 1, 4)) {
        reject("successor label must match ADR number: " target)
    }
}
END {
    check_section()
    check_status()
    exit failed
}
' docs/adr/*.md >&2
