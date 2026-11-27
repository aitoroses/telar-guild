# The garden is a measured loop of bounded proposals

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 12, 39, 45, 47 and 48.

On 2026-11-27 the User (Aitor) chose to treat the shape of each codebase, its **garden**, as a closed loop that is programmed and can be tuned: measure → target → judged proposal → outcome → the effect measured.

- **Measured per repo** (decision 45): growth, pruning, structure and navigation, with programmable targets, as part of health. How a measure is taken is programmable too: a program (a structural analyzer, a script, CI) or an agent who looks and returns a number with evidence, as a score or an estimate.
- **Navigation is scored** (decision 48): from time to time a fresh reader follows the path to answer "where does X live" or "what happens when Y", and gives a calibrated score with evidence.
- **Gardening is the proposal step of the health round** (decision 39). Proposals are ranked by a judgment, and their result is measured after they land.
- **Proposals are debts of the lead** (decision 12), at most N open at once. The lead accepts one by opening an outcome, or declines it with a reason. Nothing is ignored silently, and proposals do not pile up.
- **Gardening is continuous and separate** (decision 47): small gardening outcomes, apart from product outcomes, come from the health round, with a bound on how many are open.

Pruning inside every product outcome is a separate rule ([ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md)).
