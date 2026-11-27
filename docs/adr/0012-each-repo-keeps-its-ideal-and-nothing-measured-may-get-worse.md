# Each repo keeps its ideal, and nothing measured may get worse

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 10 and 11.

On 2026-11-27 the User (Aitor) chose to keep each codebase's **ideal** in its own repo, as `docs/ideal.md`, with one check for each measurable sentence. An area's ideal lives in the team's configuration. Health is then measured, not felt. In operator nobody measured the shape of the code, and hotspots grew unchecked.

- A `health` case runs after each closed outcome (a small round) and weekly (a full round). The architect answers with a Reading.
- The architect also reads each outcome's design.
- The health file is a view of the trail, never written by hand ([ADR 0035](0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md)).

**Nothing measured gets worse** (decision 11): an outcome cannot close if any measure of the ideal got worse, unless an explicit decision with its class says otherwise. Each close leaves the codebase at least where it was.
