# The verifier proves on the outcome before the build

2026-12-04 · User decision (2026-12-04, the approved First-Pass Quality and Low-Cost Wave). Amends [ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md).

On 2026-12-04 the User approved the First-Pass Quality and Low-Cost Wave, which asks that the verifier's proof exist before the build starts. This amends the flow in [ADR 0009](0009-an-outcome-runs-from-order-to-seen-with-three-blind-readings.md), where the proof was written beside the build:

- **A proving state.** When `readers` is `"full"` and `changeKind` is `"new-shape"`, the lead's `Go` moves the outcome from `going` to `proving`. No head exists while proving. The lead could escalate from it until the amendment below.
- **The proof lives on the outcome.** The verifier answers `proof-written` on the outcome itself with `scenarios`, typed refs to proof scenarios, and `checks`, each a `title`, a `setup`, a `command` and the output `expected` once the order is met. The answer sets `proofScenarios` and `proofChecks` and moves the outcome to `building`. The `proof` protocol and its child case are gone.
- **The verifier writes from the order.** It reads the outcome's `doneWhen`, any `approvalTerms`, `invariants` and `outOfScope`, never the builder's code. For example, an approval can require the existing command to retain its latency even when `doneWhen` describes only its output.
- **Everyone runs the checks.** The builder runs every `proofChecks` entry at its head before opening the pull request. Every result reading carries `proofChecks`, and the verifier's reading runs each one and reopens on any output that differs from `expected`.
- **Other paths do not change.** With `readers: "reviewer"`, or on a `same-shape` or `move` design, `Go` still moves straight to `building`.

## Why

A proof child ran beside the build, so a builder could open the pull request before any proof existed and build to its own reading of the order. telar v0.15.0 has no effect from a child onto its parent, and a blind reading sees only its own case and its parent ([ADR 0027](0027-a-seat-sees-its-case-its-parents-and-its-children.md)), so checks recorded on a proof child stayed invisible to the verifier's reading. On the outcome, the builder and every reading see them.

## Consequences

- No builder result is accepted on a full, new-shape outcome until the proof is recorded.
- Cases opened on an older spec keep their proof children and replay unchanged.

## Amendment (2026-12-05)

In `proving` the lead has no exit, the same as in `building`. The lead's only debt there was `LeadEscalation`, which telar counts as a waiting debt, so the host woke the lead on every pass while the verifier wrote the proof. `proof-ready` no longer needs `noOpenEscalation`, because `Go` already requires no open escalation and nothing opens one in `going` or `proving`.

## Amended

Successor: [ADR 0089](0089-the-lead-sends-a-proof-that-misreads-the-order-back-to-the-verifier.md).

The successor lets the lead send a proof that misreads the order back from `building` to `proving`, once per outcome.

## Status

Amended
