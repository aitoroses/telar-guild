# A project is production-ready when one of its repos has a production check

2026-11-27 · build log, a design decision for the configuration; [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 22.

Decision 22 made a project not production-ready when it has neither a production check nor an agent's judgment with evidence ([ADR 0011](0011-seen-in-production-is-a-production-check-or-a-judgment-with-evidence.md)). Projects have several repos ([ADR 0007](0007-a-repo-is-first-class-and-settings-resolve-by-specificity.md)), and a project often mixes services with libraries that have nothing to check in production.

On 2026-11-27 the maintainer, running the build on the User's (Aitor) handover, chose that a project marked production-ready must have at least one repo with a live production check: an endpoint, a log query, or an agent's judgment. Every other repo declares itself not production-ready, with a reason, so the absence is explicit rather than silent.

The Milestone B design review settled the mixed case. When a project has both an observed check and an agent judgment, use the observed check. See [the design decision at the time](https://github.com/aitoroses/telar-guild/blob/67e0173/docs/design/README.md#open-questions).

## Status

Accepted
