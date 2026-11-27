# Vital signs are named queries, one family per goal

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 34.

On 2026-11-27 the User (Aitor) chose to measure whether guild pays for itself with **vital signs**: named queries, one family for each of guild's goals.

- **Works:** the proof passes the first time; escaped defects.
- **Converges:** distance to the ideal; measures that got worse; prunes done.
- **Arrives:** time from order to seen in production; the share of outcomes that reach seen; the User's touches per outcome.
- **Costs little:** money and tokens per outcome; wakes with no act; review rounds; the User's attention.

The feedback loop of every project is measured too: build, lint, typecheck and test durations, and CI workflow durations.

Each measure can have a **target** to steer toward, and gardening follows a published set of engineering principles named in decision 34, which `telar-guild` ships as its principles catalog. Both are programmable.
