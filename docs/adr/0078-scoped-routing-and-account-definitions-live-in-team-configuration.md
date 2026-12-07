# Scoped routing and account definitions live in team configuration

2026-12-02 · User decision (2026-12-02, D2). Amends [ADR 0005](0005-seating-and-account-pools-replace-the-roster.md).

On 2026-12-02 the User chose one declarative surface in `telar.config.ts` that separates declared accounts (`accounts[]`) from scoped routing rules (`routing[]`):

- **Declared accounts (`accounts[]`)** hold each account's billing, auth, and provider boundary: `id`, `provider`, `cap`, optional `defaultModel`, `defaultEffort` (unified 5-level `low | medium | high | xhigh | max`), `providerOptions` (string key/value map, refusing prototype-polluting keys such as `__proto__`, `constructor`, and `prototype`), `allowedAreas`, and `enabled` (defaults to `true`).
- **Scoped routing (`routing[]`)** maps a `match` scope (`{ area?, project?, topicKind?, role? }`, where `{}` is the installation default) to a preferred target `prefer` (`{ account, model?, effort? }`) and an optional ordered `fallback` chain.
- **Admission invariants:** `admitGuildConfig` and `telar check` refuse unknown `account` references in `prefer` or `fallback`, undeclared `match.area` or `match.project`, duplicate canonical `match` scopes, duplicate `account.id`, and any target account whose `allowedAreas` excludes the rule's direct `match.area` or inferred `match.project` area.
- **Deterministic specificity:** `resolveRoutingRule` selects the single matching rule with the highest power-of-2 bit weight: `project` (+8) > `area` (+4) > `topicKind` (+2) > `role` (+1). Because duplicate `match` scopes are refused at admission, resolution is unambiguous and independent of rule order.
- **Adopted rules projection:** `guildInstallation` projects normalized `accounts` and `routing` into `rules` (`powers.read.rules()`), leaving `cases_hash` untouched so live configuration edits adopt cleanly without restarting the host or invalidating open cases.
- **Backwards compatibility:** omitting `routing` keeps existing single-provider runner seating working unchanged.
- **Safe configuration edits:** the `chief-of-staff` guide requires validating a copy with `telar check` before replacing a live `telar.config.ts` so a syntax error never stops the host.

## Why

Conflating account pools with per-role seating left provider options, model defaults, area boundaries, and failover chains split across `accounts`, `seating`, and runner options. Keeping `accounts[]` and `routing[]` in `telar.config.ts` and projecting them into adopted `rules` makes every routing change validated at admission, audited in `trail.sqlite` via `rules-adopted`, visible to every seat (including blind readers), and hot-applicable without sidecar files.

## Consequences

- Teams edit one file (`telar.config.ts`) to adjust account defaults, disable an account, or change scoped routing, and `telar host` adopts the new `rules` on the next pass.
- Runtime hot migration and reactive failover consume the projected `rules.accounts` and `rules.routing` via `resolveRoutingRule` in the follow-up runtime slice.

## Status

Amended

## Amended

Successor: [ADR 0101](0101-a-routing-rule-can-match-a-design-size.md).

The successor adds an optional design-size bound, `match.maxEstimatedLines`, that breaks ties between rules of equal specificity.
