# Alerts and automations are reactions

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 16, 30, 31 and 32.

On 2026-11-27 the User (Aitor) chose one mechanism for everything that starts work on its own: a case starts from a world event, a schedule or a condition on a query (decision 30).

- **Automations are user land** (decision 31). telar's std ships a `reaction` protocol (trigger → judgment → route) with a dedupe key and a bound. Each automation is a file that uses it, or writes its own protocol. Examples: CI triage, routing a feature to a protocol by its complexity, a first review pass on a pull request.
- **An alert** is a query, a condition, a cadence and an owning role (decision 16). When it fires it opens a case for that role; when it needs the User, that case is a conversation. At most one alert case per rule is open at a time, so alerts are owned and never spam. An alert is the query-condition case of the same mechanism.
- **Sources** (GitHub, CI, chat, cron) are world plugins with granted powers (decision 32). Each turns events into typed facts at the boundary, so everything inside is typed.

Each firing is a case, so it is traced, bounded and measured like any other work.

## Status

Accepted
