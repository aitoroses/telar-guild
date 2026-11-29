# Measures are long-format rows with fixed dimensions and a catalog

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 15, 18, 40 and 41.

On 2026-11-27 the User (Aitor) chose to store measures in long format, one row per measure, so they can be consumed and aggregated by anyone:

- **Fixed dimensions:** case, project, repo, role, seat, model, account and spec version. (`repo` joined with decision 40.)
- **A measure catalog** declares each measure's name, unit, kind (counter, gauge or duration) and the aggregations that make sense for it, so every consumer sums and averages the same way.
- **Daily rollups are views**, not stored tables.
- A measure a repo does not produce is n/a, never zero (decision 41).

With fixed dimensions, a question such as "which model's changes need the fewest review rounds?" is one query.

An OpenTelemetry export is an optional plugin, left for later (decision 18).

## Status

Accepted
