# Work and roles

Work in guild runs as cases inside [areas, projects, and repos](why-guild.md#areas-projects-and-repos). Each case follows a declared protocol, and each step belongs to a named role.

## Conversations and topics

Unstructured chat mixes unrelated goals until nothing closes cleanly. A team needs a bounded place to talk through one goal and track the work it starts.

A **topic** is a **conversation** case opened inside an [area](why-guild.md#areas-projects-and-repos). Each conversation has a `kind` (`subject`, `person`, or `ritual`) and a `doneWhen`. A **ritual** is a recurring conversation on a cadence, such as a weekly review, where each case follows the previous one. A conversation stays open until all of its child cases close, including any `delegation` child opened when [federation](configuration-and-seating.md#federation) is enabled to track a case in another registered instance.

This structure isolates one goal per conversation and connects every change back to the discussion that started it.

## Outcomes and orders

Talking about a change does not guarantee it gets designed, reviewed, and verified before landing. Delivery needs its own lifecycle separate from the conversation that asked for it.

An **outcome** is one unit of software delivery for a [project](why-guild.md#areas-projects-and-repos). An **order** opens an outcome with a `title`, a `doneWhen`, and a `subtraction` stating what the change removes or simplifies. Every outcome moves through design, build, review, merge, and close, or splits into flat child outcomes when a design or result exceeds the size limit.

Separating outcomes from conversations lets one conversation start several independent changes while waiting for all of them to finish.

## Roles

When one agent both designs, builds, and reviews its own change, blind spots pass unchecked. Visibility also leaks when a reviewer reads the builder's notes before judging the code.

guild defines eleven roles with explicit seat bindings and trail views:

| Role             | Job                                                             | Binding         | View      |
| ---------------- | --------------------------------------------------------------- | --------------- | --------- |
| `user`           | The **User** guild works for; answers blocks and decisions      | `all`           | `all`     |
| `chief-of-staff` | The **chief of staff** facing the User in conversations         | `all`           | `all`     |
| `area`           | The **area seat** holding one area's context and opening topics | `ancestor:area` | `lineage` |
| `area-architect` | The **area architect** answering for quality across one area    | `ancestor:area` | `lineage` |
| `topic`          | Holds one conversation with the User                            | `case`          | `lineage` |
| `lead`           | The **lead** running a project's outcomes from order to close   | `field:project` | `lineage` |
| `architect`      | The **architect** writing each outcome's design for a project   | `field:project` | `lineage` |
| `builder`        | The **builder** building an outcome's change from the design    | `case`          | `lineage` |
| `verifier`       | The **verifier** writing and running an outcome's proof blindly | `case`          | `blind`   |
| `reviewer`       | The **reviewer** trying to break the result and auditing tests  | `case`          | `blind`   |
| `maintainer`     | The **maintainer** improving guild through measured changes     | `all`           | `all`     |

A `blind` view restricts a seat to its own case and parent metadata. A `lineage` view exposes the case's ancestor chain. An `all` view sees every case in the installation.

Clear role boundaries unlock independent verification before any change merges.

## Proofs and readings

Tests written only by the builder confirm what the builder remembered to check. Reviews that rely on the builder's walkthrough miss defects the diff itself exposes.

When the lead gives go on an outcome, guild verifies the result through blind child cases:

- A **reading** is a blind evaluation of the built commit head. By default (`readers: "reviewer"`), or whenever a design is `same-shape` or `move`, guild opens one reading for the `reviewer`, who tries to break the change, audits unjustified tests, and answers `Ready` or `Reopen`.
- A **proof** is the evidence that an outcome satisfies its order. When both `readers: "full"` and `changeKind: "new-shape"` hold, the `verifier` writes the proof blindly from the order before the build submits, and guild opens blind readings for `architect`, `verifier`, and `reviewer`. With `readers: "full"` on a `same-shape` or `move` design, the build proceeds without a proof and only the `reviewer` reads the result.

<details>
<summary>Findings</summary>

When a reader answers `Reopen`, each finding records a title, detail, and supporting evidence. Storing runnable reproductions with findings is an undecided proposal and is not implemented; see **Reproduction** in [GLOSSARY.md](../../GLOSSARY.md#work).

</details>

Blind proofs and readings give the lead concrete evidence before merging.

## Released, seen, and production checks

Merging a pull request does not prove the change reached users or works in production. Treating merge as finished hides broken deployments.

After the lead merges, an outcome enters **released**. Moving from released to **seen** depends on whether the project is **production-ready** (at least one of its repos has a live **production check**, and every other repo explains why it has none):

- On a production-ready project, guild observes the change in production through a repo's production check (an HTTP endpoint, a log query, or an agent check with evidence) before closing.
- On a project that is not production-ready (`productionReady: false`), the lead explicitly ends the outcome at released (`EndAtReleased`) before closing when the repo declares a `measureCommand`, so closing still checks that no measure regressed.
- On a project that is not production-ready whose repo declares no `measureCommand`, guild closes the outcome automatically once all its child cases have ended. The lead answers neither `EndAtReleased` nor `Close` ([ADR 0079](../adr/0079-an-outcome-on-a-repo-with-no-measure-closes-by-itself-at-released.md)).

Work and roles define who acts at each phase of a case. Next, [Needs and messages](needs-and-messages.md) explains what lets each step move and how seats communicate.
