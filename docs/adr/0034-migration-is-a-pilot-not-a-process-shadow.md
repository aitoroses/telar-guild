# Migration is a pilot, not a process shadow

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 74(b) and 76.

On 2026-11-27 the User (Aitor) chose not to run guild in the shadow of operator, because guild's protocols differ from operator's and a side-by-side run of two different processes compares nothing.

Instead, migration is a **pilot** (decision 74(b)): one real project moves to guild whole, with a way back to operator. It is compared on outcomes against its own operator baseline in an equal earlier window: money per outcome, time to seen, the User's touches, escaped defects and the health trend.

The baseline is a one-off report of the old numbers, written once and never integrated into guild (decision 76). Under the clean room ([ADR 0001](0001-guild-is-rebuilt-from-its-spec-in-a-clean-room.md)), operator's data does not enter guild.
