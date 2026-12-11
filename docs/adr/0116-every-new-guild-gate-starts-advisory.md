# Every new guild gate starts advisory

2026-12-12 · builds on telar's `CheckDecl.advisory` (`telar#552`, pinned `telar >= 6.13.0`), [ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md), and [ADR 0103](0103-a-debt-with-no-moving-variant-is-standing.md).

## Decision

Every new guild check starts advisory and promotes to gating only after real passes are recorded on the trail:

1. **One check declaration helper (`modules/protocols/lib/checks.ts`).** Every protocol check in `modules/protocols/lib/` goes through `guildCheck(id, def, options?)`, removing raw `telar/spec` `check()` imports outside `checks.ts` ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)). Any check id absent from `PROMOTED_GUILD_CHECKS` compiles with `advisory: true`. Promoted ids omit `advisory`, keeping canonical specs unchanged for existing installations. Advisory check needs live at top-level step needs, never inside `anyOf`.
2. **Eleven grandfathered gates.** The eleven checks already established on `main` (`ci.green`, `github.merged`, `release.published`, `result.prod-size`, `production.seen`, `health.no-regression`, `guild.delegation-target`, `instance.case`, `guild.prior-resolutions-cover`, `guild.prior-resolutions-fixed`, `guild.unresolved-verdicts-exhausted`) stay gating as `grandfathered` entries in `PROMOTED_GUILD_CHECKS`. The grandfathered set may only shrink.
3. **Evidence-backed promotion on the trail (`gate-promotion`).** A root conversation exposes optional step `propose-gate-promotion` (`ProposeGatePromotion { project, check, title, rationale }`, answered by `user` or `chief-of-staff`, bounded by `exchanges`, adding zero required fields to `conversation`). It opens a `gate-promotion` child case scoped by `project` for the persistent project `architect` (`reviewing` -> `promoted` | `kept-advisory`). `Promote` requires `promotionDecisions`, whose `evidence` array is `nonEmpty: true` so admission refuses promotions without typed refs to real passing work; `KeepAdvisory` records the reason and optional decisions. Both append `DecisionRecord` entries via `recordDecisions`, so `telar query decisions` reads promotion decisions unchanged.
4. **CI enforcement (`lint/check-gates.ts` + `lint/gate-baseline.json`).** `just lint` runs `node lint/check-gates.ts --check` (no new just recipe) and CI passes `GATE_BASE`. It refuses raw `telar/spec` `check()` imports in `modules/protocols/lib/*` outside `checks.ts`, verifies compiled default and federated specs match `PROMOTED_GUILD_CHECKS` and `lint/gate-baseline.json`, refuses newly added checks starting gating against `GATE_BASE`, refuses growing `grandfathered` or `stdGating` entries, refuses promoting without non-empty `{ case, decision, evidence }`, and refuses stale entries.

## Why

Shipping a brand-new check directly as a blocking gate turns any observer bug, auth edge case, or misconfiguration into an immediate outage across open cases. Starting every new check advisory lets telar observe and record real verdicts without blocking delivery until the project architect records a promotion decision backed by real passes.

## Consequences

- A PR that introduces a new guild check calls `guildCheck()` and adds an `"advisory"` entry in `lint/gate-baseline.json`. A broken or unobserved verdict is recorded on the trail and never blocks the guarded step or case.
- A follow-up promotion PR cites the `gate-promotion` case id, the architect's decision id, and its real-pass evidence refs in both `PROMOTED_GUILD_CHECKS` and `lint/gate-baseline.json`, flipping the compiled check from advisory to gating.
- No new team configuration fields or public declaration exports are introduced.

## Status

Accepted
