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

### What counts as done?

The order states the user-visible result and what gets simpler. Readers receive both
on every round. A blocking report names the obligation, reproduces the failure and
explains the impact. Improvements can travel with a passing verdict.

Use `telar query delivery-contract <case> --json` to compare the original order and first approved design with a replacement or a later reading.
For work approved through Retro or Garden, `approvalTerms` shows the chief's conditions alongside the original acceptance criteria. A missing value means the order recorded no separate terms. Check the original decision before spending more.
Use `telar query delivery-reviews <case>` for repeated attempts and
`telar query delivery-budget <case> --json` for shared time and spend.
`telar query delivery-budget all --json` includes historical deliveries.

Before requesting another correction, run `telar query delivery-reviews <case> --json`.
Counts include recorded replacements. The grant and interruption belong to the requested outcome.
A fact in `extraReopenUsed` means the single extra correction was spent. A missing historical field
reads `unknown`. Check `telar case <case>` for the remaining conditions.

A missing price makes the reported cost a lower bound. Counts and line estimates
are evidence for planning. The lead records the reasons for Go before work starts.

### How much should a delivery cost?

A project can start by measuring its own history. Here is an example of the optional
`delivery` field on a project. Pick values from comparable work and check how many
turns have prices. These numbers are illustrative.

```ts
export const delivery = {
  mode: "observe",
  base: { maxElapsedMinutes: 120, maxCostUsd: 30, maxReopenRounds: 2 },
  rules: [
    {
      when: { orderKind: "OrderPart" },
      budget: { maxElapsedMinutes: 90, maxCostUsd: 20, maxReopenRounds: 1 },
    },
  ],
} as const;
```

An order shares time and cost with its parts and recorded replacements. Each result
keeps its own correction count. Time starts when the order can start. Explicit
suspensions and waits for the user are excluded. The lead can lower limits in
`Go.budget`. The user can increase them on the root.

Refresh `telar query delivery-budget <case> --json` just before Go. The architect
can submit a design while its turn is still running. A first read with zero
turns can miss that cost. The cap covers the whole delivery, including design
and lead work. For a $10 cap with $3 recorded, at most $7 remains. Reserve
room for unfinished and unpriced turns before committing the rest.

A seat can see the delivery limit but miss the work records behind the total.
When the view returns zero turns, use the root case ID in place of `ROOT`.

```sh
telar cases --under ROOT --all --flat --limit 0 --fields case,cost --json
```

Sum each visible case's `cost.usd` once. The amounts already split shared
turns. Include closed reviews. Treat this as a subtotal if there are missing
prices, pending turns, hidden cases or replacements outside the tree.
Keep the original limit when the remaining allowance is uncertain.

With `observe`, work continues at the limit. With `enforce`, the host defers new
automatic turns and lets active turns finish. Use the matching Telar release with
turn admission enabled. Check `telar status` and the budget view for the reason.
From the manual user seat, submit `ExtendDelivery` to the root, for example
`{"_tag":"ExtendDelivery","extension":{"minutes":20,"usd":0,"rounds":0,"reason":"Run the agreed final proof"}}`.
An extension adds to the allowance and leaves previous work and required checks intact.

## Getting started

Install the [Telar binary](https://github.com/aitoroses/telar#quickstart). In an empty directory, initialize a team with the published Guild release and check it.

<!-- x-release-please-start-version -->

```sh
telar init github:aitoroses/telar-guild@v0.79.10
telar check
```

<!-- x-release-please-end -->

You can try this without credentials or a source checkout. Keep the import that `telar init` wrote. Follow [Configure your team](docs/how-to/configure-your-team.md) to add your first project and choose who fills each role. The guide starts with manual seats so you can try the workflow before connecting an agent.

```sh
telar host --once
telar status
```

## What needs attention?

Ask the chief for [project status](docs/learn/work-and-roles.md#ask-for-project-status).
Run `telar query objectives` to see the original orders, what each is waiting
for and who can move it forward. A stopped attempt remains visible.

## How does the team improve?

> **Retro improves the decisions agents make.**\
> **Garden reduces the decisions agents need to make.**

Two builders missed the same check. **Retro** reconstructs what each builder saw and why both thought the work was ready. **Garden** asks why anyone had to remember a separate command. It tries adding the check to the default command, measures the cost and tests whether the reminder can go.

Either can start independently. Garden can simplify a module or speed up a slow check even when every review passes. After a change ships, the chief looks at comparable work. Did the extra review round disappear?

Set `retro: true` and `garden: true` in your team config. The chief sees a Retro suggestion every five completed outcomes per project and a Garden suggestion every ten per repository. Retro includes interviews when a decision needs explaining.

Run `telar query investigation-progress` to see [how many deliveries remain](docs/how-to/run-retro-and-garden.md#how-many-deliveries-remain). Use `telar query improvements-due` to see what the chief can act on now.

[Choose an investigation](docs/learn/measures-and-health.md#retro-and-garden) · [Run Retro and Garden](docs/how-to/run-retro-and-garden.md) · [Improve with measures](docs/how-to/improve-with-measures.md)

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

Run `just check` before opening a PR. It uses the [pinned Telar release](telar-pin.json), selects the affected tests and, on a full run, [explores alternate paths](docs/adr/0087-just-check-explores-at-the-deepest-depth-that-fits.md). [Diagnose a slow check](docs/how-to/diagnose-a-slow-check.md) to compare the same work locally and in CI. The first run uses `gh` to download and verify Telar. Use [Conventional Commits](docs/adr/0111-guild-pr-titles-follow-conventional-commits-as-a-required-check.md) for PR titles.

To develop against a local Telar checkout, follow [Telar's build instructions](https://github.com/aitoroses/telar/blob/main/AGENTS.md). Build the CLI and run `pnpm --dir packages/telar build` there. In Guild, run `pnpm add -D telar@link:<checkout>/packages/telar` and set `TELAR_BIN` to the built executable. CI uses the pinned release.

Guild uses Telar's shared release workflow. It checks CI on `main`, merges the release PR at its exact head and dispatches publication on the merge commit. The current workflow can merge without a successful CI run on the release PR itself. [Check each commit separately](docs/adr/0099-guild-releases-through-telars-shared-release-workflow.md#checking-a-guild-release) when investigating a release.

Each release includes `guild.telar.json`, `installation.mjs` and `installation.d.mts`. Verify any downloaded artifact with `gh attestation verify <file> --repo aitoroses/telar-guild`. See [pin updates](docs/adr/0092-guild-opens-a-pin-bump-pr-for-each-telar-release.md).

</details>

[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE)
