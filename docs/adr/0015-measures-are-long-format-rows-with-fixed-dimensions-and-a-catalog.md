# Measures are long-format rows with fixed dimensions and a catalog

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 15, 18, 40 and 41.

On 2026-11-27 the User (Aitor) chose to store measures in long format, one row per measure, so they can be consumed and aggregated by anyone:

- **Fixed dimensions:** `case`, `project`, `repo`, `role`, `seat`, `model`, `account`, `runtime` and `specVersion`. (`repo` joined with decision 40; `runtime` joined on 2026-11-30.)
- **Row shape:** `{measure, value, at, case, project, repo, role, seat, model, account, runtime, specVersion}`, where `at` is engine time in Unix milliseconds and unknown dimensions or unproduced values are `null`, never guessed or coerced to zero.
- **A measure catalog** declares each measure's name, family, unit, kind (`counter`, `gauge` or `duration`), allowed aggregations, trail source, config lever and readiness, so every consumer sums and averages the same way.
- **Daily rollups are views**, not stored tables.
- A measure a repo does not produce is n/a (`null`), never zero (decision 41).

With fixed dimensions, a question such as "which model's changes need the fewest review rounds?" is one query.

An OpenTelemetry export is an optional plugin, left for later (decision 18).

## 2026-11-30 refinement

2026-11-30 · User approval; [telar-guild#8](https://github.com/aitoroses/telar-guild/issues/8).

Added `runtime` to the fixed dimensions and fixed the 12-column vital-signs row shape `{measure, value, at, case, project, repo, role, seat, model, account, runtime, specVersion}` in `modules/queries/lib/catalog.ts`. `project` and `repo` resolve from the case or its enclosing outcome; `model`, `account` and `runtime` come from the `seat-bound` holder in place at the act (the newest `seat-bound` for the seat with `seq` ≤ the act's `seq`, telar ADR 0048), and are `null` when the runner reports none.

## 2026-11-30 work attribution

2026-11-30 · Architect review of W54 step 6, following telar ADR 0048 ("work goes to what that seat is bound to").

- The row gains two dimensions, `keyKind` (`case`, `field`, `ancestor` or `all`) and `key` (the case id, `<field>=<value>`, the ancestor case id, or `null`). They are the seat's key as of the act, and they sit after `seat`, for fourteen columns. A pre-W68 `{kind: "scope"}` binding reads as field `scope`, as telar reads it.
- `case` may be `null`, because unknown dimensions are `null`. Work by a seat whose key is not a case belongs to no case.
- Work is never split or spread over the cases a seat touched. `usd` per outcome sums the case-bound seats, `usd` per project sums field `project`, `usd` per area sums ancestor `area`, and the seats bound to all are the installation's overhead.

## Status

Accepted
