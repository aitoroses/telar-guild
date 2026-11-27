# The desk's first screen answers three questions without scrolling

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 58, 66, 67 and 69.

On 2026-11-27 the User (Aitor) chose one screen, with no scrolling on desktop, that answers three questions at a glance: what needs me, is everything flowing, and is anything wrong or expensive (decision 66). Details such as spend, history and each repo's health live in their own views, reached by deep links. The style uses rows and sentences rather than cards, after the dashboards of well-known developer tools the User named as references (decision 69).

The activity dashboard has six zones: Now, Waiting on you, Vital signs, Flow, Activity and Spend (decision 58). It is actionable in place (answer, approve, pause, reprioritize, move a seat, talk about this), filterable by time, area, project, role, model and account, and every item has a deep link. It is polished over time.

## Why

The first mock had too much scrolling and too many cards, invented data and the wrong context, and did not reach the quality bar. A desk the User must scroll to read does not answer "what needs me" at a glance.

## Consequences

- The desk shows real data in telar's shape, never invented data (decision 67). The prototype's data adapter read the existing sources and listed, as its gaps, what telar must record.
- Every action in the desk is an answer to a debt or the opening of a case ([ADR 0025](0025-panels-describe-and-clients-render.md)).
- The look is Loom ([ADR 0039](0039-the-desks-look-is-loom.md)).
