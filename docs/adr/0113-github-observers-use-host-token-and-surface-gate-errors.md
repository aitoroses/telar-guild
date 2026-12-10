# Guild GitHub observers use the host credential and surface gate errors to the lead

2026-12-09 · Amends [ADR 0110](0110-pr-size-is-observed-on-the-real-production-diff-before-reading.md), [ADR 0111 (release-waiting)](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md), and [ADR 0111 (withdraw)](0111-withdraw-ends-an-outcome-from-every-pre-merge-state-and-closes-its-prs.md).

Guild's GitHub observers and PR-closing action authenticate with telar's built-in host credential (`github:token`) rather than probing environment variables or falling back to anonymous requests, unauthenticated HTTPS GitHub observers fail admission, and every outside-service gate moves to a lead judgment carrying the error when auth or a rate limit blocks observation:

- **Single authenticated GitHub credential (`github:token`).** `modules/world/grants.ts` replaces `["env:GH_TOKEN", "env:GITHUB_TOKEN"]` with `["github:token"]`, attached only when `scheme === "https"` and `authority === "api.github.com"` (omitted on loopback `http` test servers). `modules/world/observers/github-http.ts` and `modules/world/actions/github-close-outcome-prs.ts` delete the `env:GH_TOKEN`/`env:GITHUB_TOKEN`/`none` probe loop ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)) and pass `bearerSecret: "github:token"` on every `https` call (plain `GET`/`PATCH` on loopback `http`).
- **Admission guard `checkGithubObserverAuth`.** `modules/world/grants.ts` exports `checkGithubObserverAuth(spec)`, called in `guildInstallation` beside `checkTurns`, which fails admission if any declared `guild/observe/github-*` check or `guild/action/github-*` action targeting `https` lacks a matching `roster.grants.guild.network` entry carrying `"github:token"` whose methods and `pathPrefixes` cover every declared repository endpoint (`/repos/<owner>/<name>/`).
- **Structured `observer-error` check failures on auth and rate-limit blocks.** `github-http.ts` classifies host auth errors (`GITHUB_AUTH_MISSING`, `SECRET_NOT_FOUND`), HTTP `401`, and rate limits (`429`, or `403` with `x-ratelimit-remaining: "0"` or a `rate limit` response body) into `GithubGateBlockedError`. Both `guild/observe/github-pr-prod-size/1` and `guild/observe/github-release-contains/1` catch it and return `{ ok: false, evidence: { status?, refs: [{ kind: "observer-error", id: "<CODE>: <message>" }] } }` so telar records `check-observed` (`ok: false`) with the error visible in `telar case` links instead of leaving the outcome in an endless check wait.
- **Lead recovery and escape steps for `result-sizing` and `release-waiting`.**
  - `result.prod-size` and `release.published` carry an `attempt: string` input key wired to outcome engine fields `sizeAttempt` and `releaseAttempt` (default `""`, reset on `Built`/`AlreadyMet`, and backfilled to `""` in `outcomeUpcaster` per [ADR 0100](0100-guild-declares-an-upcaster-for-each-data-shape-change.md)).
  - `result-sizing` exposes optional `LeadEscalation` and `Stop`. On `size-refused`, the lead can answer `RetrySize` (`bound("size-retries", { max: 3, onLimit: lead })`, bumping `sizeAttempt` to `cause.fact` so telar runs a fresh observation without bypassing the gate), and `size-refused-loop-escalation` accepts `boundReached("retry-size")` alongside `boundReached("reopen-size-refused")`.
  - Post-merge state `release-blocked` (`OUTCOME_TURNS["release-blocked"] = ["lead"]`) is entered from `release-waiting` via `release-check-failed` (`checkFailed(release.published)` on non-NA repos). From `release-blocked`, the lead can answer `RetryRelease` (`bound("release-retries", { max: 3, onLimit: lead })`, bumping `releaseAttempt` to `cause.fact`), `LoopEscalation` past the retry bound, `Stop`, or `LeadEscalation`. `release-waiting` also exposes optional `Stop` beside optional `LeadEscalation`.

## Why

Hosts authenticated through `gh auth login` without `GH_TOKEN`/`GITHUB_TOKEN` in the environment fell back to anonymous `GET` requests in `github-http.ts` and hit GitHub's 60 req/hr per-IP 403 rate limit while `telar.std` checks used the host's cached `github_token()`. Throwing `ObserverError` or returning `{ ok: null }` recorded no `check-observed` fact and left `result-sizing` and `release-waiting` waiting silently forever with no lead debt or `Stop` path. Routing all guild GitHub calls through telar's `github:token` secret ref, enforcing it at admission, and turning auth/rate-limit refusals into structured `checkFailed` transitions wakes the lead with the exact error and bounded retry or stop steps without weakening either gate.

## Consequences

- `env:GH_TOKEN`, `env:GITHUB_TOKEN`, and anonymous GitHub fallback are removed from guild grants, observers, actions, and generated runner docs.
- Any guild installation declaring an HTTPS `guild/observe/github-*` observer without `"github:token"` in `roster.grants.guild.network[].secrets` fails admission.
- Auth and rate-limit failures on `result.prod-size` and `release.published` transition immediately to lead-owned `size-refused` and `release-blocked` carrying the `observer-error` ref and HTTP status, never stalling silently.
- `outcomeUpcaster` backfills `sizeAttempt` and `releaseAttempt` to `""` so open outcomes upgrade with zero pinned cases.
- [ADR 0110](0110-pr-size-is-observed-on-the-real-production-diff-before-reading.md), [ADR 0111 (release-waiting)](0111-an-outcome-waits-for-a-published-release-containing-its-merge-commit.md), and [ADR 0111 (withdraw)](0111-withdraw-ends-an-outcome-from-every-pre-merge-state-and-closes-its-prs.md) are amended.

## Status

Accepted
