# Feedback to agents is derived from the spec and the trail, plus typed guides

User, 2026-11-26, in the protocol grilling (section "feedback to agents (settled)" and the programmable-briefs line under "protocol") · telar ADR 0044.

Guild follows [telar ADR 0044](https://github.com/aitoroses/telar/blob/3f0a66fca98fa7d6c6706029ba16c64979cbaf48/docs/adr/0044-feedback-to-agents-is-derived-from-the-spec-and-typed-guides.md).

1. **Derived layer.** telar derives from the spec and the trail what a seat owes, what is missing, why a refusal happened, and the contract to answer with. This extends [ADR 0003](0003-each-message-kind-is-a-schema-and-a-logic-less-template.md) beyond message answer schemas to the full debt, brief, and refusal surface.
2. **Typed guides.** Guild writes typed guides on each role, step, condition, class, and contract. A role's guide holds judgment, and the other guides hold procedure. A guide is a typed template whose holes are case or effect data. Nothing runs at run time. Spec admission checks every hole against the case or effect schema, and guides hash into the spec version so every case reads the guides of the version it started on.
3. **Programmable briefs.** Guild composes briefs from the closed set of pieces (`you`, `owes`, `guide`, `asked`, `parentOrder`, `file`, `summary`), checked at admission and compiled at the spec's version. `telar show` composes the brief for the seat. A lasting seat gets only the new debt's part.
4. **Refusals.** Every refusal returns `{code, message, fix}` together with the guide of the unmet condition.
5. **No seat procedure or judgment outside the spec.** No seat procedure or judgment lives outside the spec. Seats need no skill. `skills/guild` is deleted when the guides exist ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).
6. **Check feedback.** A check returns a value, its evidence and a hint.

## Consequences

- Not built yet:
  - `guide` fields on spec pieces (roles, steps, conditions, classes, contracts) and hole checks during spec admission in telar
  - `telar show` composing briefs from the closed set of pieces and rendering guides at the case's spec version
  - refusals attaching the guide of the unmet condition
  - moving guild's seat procedure and role judgment into guides and deleting `skills/guild`
- Until those land, `skills/guild/SKILL.md` stays as the temporary seat reference and is deleted once replaced ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).

## Status

Accepted
