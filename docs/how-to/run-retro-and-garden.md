# Run Retro and Garden

Find out why reviews keep catching the same issue, test a fix and check whether it helps. Start with a [configured team](configure-your-team.md) and a project with completed work. This example uses project `alpha` and repo `alpha-svc`. Replace both with your own ids.

## Enable investigations

Add `retro: true` and `garden: true` to the top level of the existing team configuration. For a single project, put them in that project's `overrides` instead. See [Retro and garden settings](../reference/config.md#retro-and-garden) for proposal limits and schedules.

If upgrading, remove `maintainer` from seating, machine roles and routing. Leave `retro` and `gardener` on their default [manual seating](../learn/configuration-and-seating.md#seating-and-runners). Arrange a disposable, offline VM for [source inspection](../../skills/guild/improvement-workspace.md).

Check the configuration. Let the host adopt it on its next pass or run one pass yourself.

```sh
telar check
telar host --once
```

## Ask the chief of staff

Ask “Which review findings keep coming back in alpha?” The chief opens [Retro](../learn/measures-and-health.md#retro-and-garden) in the project's area. Ask about a single completed outcome to leave the full project window untouched.

```sh
telar query retro-window alpha all --limit 0 --json
```

Look for matching findings across outcomes. If two reviews caught the same invalid input, ask for a Garden `weeds` pass in `alpha-svc` to test whether a check would catch both. You can also start with Garden directly.

```sh
telar query garden-context alpha alpha-svc --json
```

The operator handling each manual seat follows [the investigation instructions](../../skills/guild/improvements.md). The host does not launch a runner for those seats. Use `telar case <id>` to find the owing seat. When more than one manual seat can answer, pass `--seat <seat>` to `telar answer`. Schedules are captured when the area opens. If you configured schedules, `telar query improvements-due --json` lists suggested runs for the chief to open.

## Decide and measure

A clean run ends without a decision. Otherwise the chief brings the findings to a [ritual](../learn/work-and-roles.md#conversations-and-topics). Approve specific proposals, decline with a reason or defer until named cases end. For example, approve just the input check and ask whether invalid inputs still reach review over the next ten comparable changes.

```sh
telar query improvements alpha
telar query improvement-history alpha --json
```

The first query shows pending work. The second connects each proposal to its decision and any delivery and assessment. For an accepted change, follow its [outcome](../learn/work-and-roles.md#outcomes-and-orders). After delivery, check the [improvement](../learn/measures-and-health.md#improvements) for evidence of benefit, regression or an inconclusive result.

For example, if two reviews caught the same missed check, reuse the problem key from the history. Have Garden reproduce a past failure and a good change in isolation. Try wiring the check into the standard verification command and trimming the [repository instructions](../learn/configuration-and-seating.md#repository-instructions) to a pointer. Ask a contributor to find and run the check from a clean checkout. After an approved change lands, compare extra review rounds for the same problem across equivalent changes. Leave the result inconclusive until there is enough evidence.
