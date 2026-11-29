# Every text a person reads is a Brief

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 60, 63 and 64; [telar-proto#28](https://github.com/aitoroses/telar-proto/issues/28).

On 2026-11-27 the User (Aitor) set a rule for every generated text a person reads: it carries the context to act on it, the way one briefs a manager for a decision, and never a bare id.

- **The Brief** (decision 60). Whatever is shown to a person uses std's `Brief`, or a shape that extends it: a headline, context, the ask, options each with its consequence, a recommendation with its reason, evidence as typed refs, and urgency.
- **Typed refs, never bare ids.** Ids appear only as typed refs (`CaseRef`, `PrRef`, `RunRef`, …), which renderers show as titled links. A bare id in the prose fails the check.
- **A clarity judgment before the User** (decision 63). Every Brief passes the judgment "can someone with no context decide from this alone?", answered yes or missing (with what is missing), before it reaches the User. The User's "not clear" corrections calibrate it ([ADR 0022](0022-corrections-are-classified-facts.md)). In the spec's story 42, a Brief that fails goes back to its author.
- **Mobile first** (decision 64). Each piece has its phone layout first, and the schema's length limits keep texts whole on a phone.

## Why

In operator, what reached the User was often a bare id with no context, which the User could not act on from a phone. A shape with a field for each part of a decision cannot be sent without them.

## Status

Accepted
