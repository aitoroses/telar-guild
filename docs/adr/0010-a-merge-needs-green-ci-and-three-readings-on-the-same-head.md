# A merge needs green CI and three readings on the same head

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 21.

On 2026-11-27 the User (Aitor) chose that an outcome merges only when CI is green and the three readings are ready, all on the same head. There is never an admin merge, and a rerun happens only on the current head. A gate that can be bypassed, or that judges an older head than the one merged, does not mean anything.

The merge action is programmable and its authorization is a class, so any seat may pay it: a lead, a program, or the User pressing "approve" in the desk. Moving an approval from a person to a program, or back, is a configuration change.

The design allows the approval from the desk, but it is not built now.
