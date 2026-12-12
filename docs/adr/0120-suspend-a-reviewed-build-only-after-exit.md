# Suspend a reviewed build only after exit

## Status

Accepted

Extends ADRs 0109 and 0119 for telar #599.

## Decision

Teams using shared builder turns can configure an inactivity warning and a later review threshold. The chief reviews the outcome and records a reason to suspend it. Telar checks that the host has stopped, the case is actionable, the turn has exited and the lease has returned. Inactivity alone leaves the build slot occupied.

A suspended outcome remains open with its case identity and workspace. It occupies no build slot. The chief can resume it with a reason. It enters the existing reopening state and competes for admission in the normal queue.
