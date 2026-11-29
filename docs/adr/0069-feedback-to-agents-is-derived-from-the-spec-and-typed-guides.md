# Feedback to agents is derived from the spec and the trail, plus typed guides

User, 2026-11-26, in the protocol grilling (section "feedback to agents (settled)" and the programmable-briefs line under "protocol") · telar ADR 0044.

Guild follows [telar ADR 0044](https://github.com/aitoroses/telar/blob/3f0a66fca98fa7d6c6706029ba16c64979cbaf48/docs/adr/0044-feedback-to-agents-is-derived-from-the-spec-and-typed-guides.md).

1. **guild writes the guides.** Guild writes a typed guide on each of its roles, steps, conditions, classes and contracts. A role's guide holds that role's judgment (what a reviewer weighs, what a lead decides), and a step's guide holds the procedure to pay it. This extends [ADR 0003](0003-each-message-kind-is-a-schema-and-a-logic-less-template.md) from answer schemas to every piece.
2. **guild composes its briefs** from the pieces telar ADR 0044 names, one brief per role.
3. **guild ships no seat skill.** `skills/guild` is deleted in the PR that moves its last section into guides ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)). Until then it is the temporary seat reference.

## Consequences

- Not built yet:
  - moving guild's seat procedure and role judgment into guides and deleting `skills/guild`
- Until those land, `skills/guild/SKILL.md` stays as the temporary seat reference and is deleted once replaced ([ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)).

## Status

Accepted
