<a id="telar-guild"></a>

![Guild • Software delivery](docs/assets/guild.svg)

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="docs/how-to/configure-your-team.md">Team setup</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="https://github.com/aitoroses/telar-guild/releases">Releases</a> ·
  <a href="https://github.com/aitoroses/telar">Telar</a>
</p>

# From a request to a verified change

**Guild gives people and coding agents a shared way to ship software.** Tell the chief of staff what you want to change. Guild defines who designs it, who builds it, who reviews it and what evidence counts as done.

[Telar](https://github.com/aitoroses/telar) runs the workflow and records each decision. Guild supplies the software delivery rules. Your team brings its repositories, checks and choice of runners in a private `telar.config.ts`.

**Every project should get easier to work on with Guild.** Each repository teaches contributors how to build and verify a change in its own [`AGENTS.md`](docs/learn/configuration-and-seating.md#repository-instructions). When a team [fixes a recurring problem](#how-does-the-team-improve), the next contributor benefits even if they have never used Guild.

## What happens to a request?

> “Stop duplicate invoices when a customer retries checkout.”

| Stage       | What the team does                                                                                | What you can inspect                                                    |
| ----------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Define**  | The chief turns the request into an outcome with a testable `doneWhen`.                           | Two attempts for the same payment must produce one invoice.             |
| **Design**  | The architect proposes where to enforce uniqueness. The lead reviews the plan before work begins. | The design, its scope and what it removes.                              |
| **Build**   | A builder implements the change and reproduces the retry.                                         | A change linked to the outcome and the checks it ran.                   |
| **Review**  | An independent reviewer tests the result. A finding can send it back for another round.           | Which revision was read, what failed and how it was resolved.           |
| **Deliver** | The lead follows the change through merge, release and the project’s configured checks.           | Evidence for closing the outcome, or the exact check still blocking it. |

Ask the chief for an update or use `telar cases` to find the outcome and `telar case <id> --story` to follow its history.

## Getting started

Install the [Telar binary](https://github.com/aitoroses/telar#quickstart). In an empty directory, initialize a team with the published Guild release and check it.

<!-- x-release-please-start-version -->

```sh
telar init github:aitoroses/telar-guild@v0.63.14
telar check
```

<!-- x-release-please-end -->

You can try this without credentials or a source checkout. Keep the import that `telar init` wrote. Follow [Configure your team](docs/how-to/configure-your-team.md) to add your first project and choose who fills each role. The guide starts with manual seats so you can try the workflow before connecting an agent.

```sh
telar host --once
telar status
```

## How does the team improve?

Two builders missed the same check. A reviewer caught it twice. Put that check in the repository's standard verification command and point to it from `AGENTS.md`. Now anyone running that command gets the feedback before review.

Start with `telar query vital-signs`. If reviews keep reopening for the same reason, look at the findings behind the number.

- **Retro** examines completed work. Where did the team lose time, and what keeps going wrong?
- **Garden** tests a concrete improvement in an isolated copy. Could a type, check or test catch the same mistake earlier?
- **Follow-up** connects the proposal to its decision, the delivered outcome and a later measurement. Did the extra review round disappear?

[Run Retro and Garden](docs/how-to/run-retro-and-garden.md) describes the opt-in workflow in this branch. Both roles require manual seats. For the release pinned above, start with [Improve with measures](docs/how-to/improve-with-measures.md).

<a id="how-to-read-guild"></a>
<a id="reading-order"></a>

## Documentation

| I want to…          | Start here                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Understand the team | [Why Guild](docs/learn/why-guild.md) · [Work and roles](docs/learn/work-and-roles.md) · [Decisions and messages](docs/learn/needs-and-messages.md) |
| Connect my projects | [Team configuration](docs/reference/config.md) · [Seating](docs/learn/configuration-and-seating.md) · [Runners](docs/reference/runners.md)         |
| Measure delivery    | [Measures and health](docs/learn/measures-and-health.md) · [Vital signs](docs/reference/measures.md)                                               |
| Work as an agent    | [Guild skill](skills/guild/SKILL.md) · [Telar seat guide](https://github.com/aitoroses/telar/blob/main/docs/quickstart/work-as-a-seat.md)          |

[All documentation](docs/README.md) · [Public API](docs/reference/exports.md) · [Glossary](GLOSSARY.md) · [Architecture decisions](docs/adr/)

<a id="protocols-who-does-what"></a>
<a id="conversation-conversationts"></a>
<a id="outcome-outcome-protocolts"></a>
<a id="proof-readingts"></a>
<a id="reading-readingts"></a>
<a id="judgments-clarity-design-size-result-size-seen-and-overrides--override-clarityts-sizingts"></a>
<a id="missed-ack-telarstds-missedackprotocol-added-in-guildts"></a>

### Protocols

Follow a [conversation](docs/learn/work-and-roles.md#conversations-and-topics) into an [outcome](docs/learn/work-and-roles.md#outcomes-and-orders). See how [independent readings](docs/learn/work-and-roles.md#proofs-and-readings), [judgments](docs/learn/needs-and-messages.md#judgments-questions-and-ladders) and [acknowledgments](docs/learn/needs-and-messages.md#briefs-typed-refs-and-acks) move work forward.

## Source layout

Start at the [installation entry point](installation/entry.ts). It takes the [admitted configuration](modules/config/lib/admit.ts) and builds the [Guild specification](modules/protocols/lib/guild.ts). Explore the [roles](modules/protocols/lib/roles.ts), [authorization classes](modules/protocols/lib/classes.ts), [messages](modules/messages/index.ts), [queries](modules/queries/index.ts) and [executable scenarios](modules/scenarios/lib/stories.ts).

<details>
<summary><strong>Contributing and verifying releases</strong></summary>

Run `just check` before opening a PR. It uses the [pinned Telar release](telar-pin.json), runs scenarios and [explores alternate paths](docs/adr/0087-just-check-explores-at-the-deepest-depth-that-fits.md). The first run uses `gh` to download and verify Telar. Use [Conventional Commits](docs/adr/0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md) for PR titles.

To develop against a local Telar checkout, follow [Telar's build instructions](https://github.com/aitoroses/telar/blob/main/AGENTS.md). Build the CLI and run `pnpm --dir packages/telar build` there. In Guild, run `pnpm add -D telar@link:<checkout>/packages/telar` and set `TELAR_BIN` to the built executable. CI uses the pinned release.

Releases come from [telar's shared release workflow](docs/adr/0099-guild-releases-through-telars-shared-release-workflow.md). release-please keeps a release PR open. The PR merges when `ci.yml` passes on its current head, and a 10-minute tick retries any merge that was missed. The merge commit cuts the release.

Each release includes `guild.telar.json`, `installation.mjs` and `installation.d.mts`. Verify any downloaded artifact with `gh attestation verify <file> --repo aitoroses/telar-guild`. See [pin updates](docs/adr/0092-guild-opens-a-pin-bump-pr-for-each-telar-release.md).

</details>

[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE)
