# guild declares an upcaster for each data shape change

2026-12-07 · outcome c-000561 (design f-020523, go f-020542), after telar 1.3.0 shipped upcasters in outcome c-000554 ([telar ADR 0008](https://github.com/aitoroses/telar/blob/main/docs/adr/0008-a-version-is-a-content-hash-and-open-cases-end-on-theirs.md), amended).

Since telar 1.2, a host pass moves each open case to the adopted spec version when its data, state and checks fit it. Two live cases could not move, because guild had changed the shape of their data. An outcome written before [ADR 0097](0097-an-already-met-result-skips-the-merge-path.md) and [ADR 0098](0098-a-builder-that-waits-on-another-case-answers-await.md) has no `resultKind` and no `awaits`. A conversation written before decisions were typed holds old rows `{operation, outcome, rationale, class}`. Such a case stays pinned to its version and never takes a fix that later releases make to its protocol.

- **A protocol whose data shape changes names an upcaster.** `outcome` names `guild/upcaster/outcome/1` and `conversation` names `guild/upcaster/conversation/1`. Both live in `modules/protocols/lib/upcasters.ts` and are listed in the installation's `upcasters`.
- **An upcaster fills only the fields the adopted schema rejects, from the case's data and facts.** It reads no clock, network, file or configuration. telar refuses an upcast that changes any other field.
- **The outcome upcaster** sets a missing `awaits` to `[]`, because no old version has the state `awaiting`. It sets a missing `resultKind` to `already-met` when the case's last builder result is `AlreadyMet`, and to `built` otherwise, the engine default.
- **The conversation upcaster** maps each old row to the typed row the decisions query already reads from it. The row keeps the answer that decided it (`fact`) and who decided (`role`), both taken from the first answer in the batch that appended the row. Its decision is `<outcome> <operation._tag>` with the rationale as `why`.
- **An AlreadyMet outcome already in `merge-requested` leaves for `released`.** Before ADR 0097, an AlreadyMet result went on to merging, and its `Merge` waited for `github.merged`, which only a pull request whose head matches the result can meet. The step `already-met-merge-requested-released` takes such an outcome to `released` once its upcast `resultKind` is `already-met`. The `github.merged` gate stays for a Built result, and a new AlreadyMet outcome never reaches `merge-requested`.
- **A row an upcaster cannot map keeps the case pinned.** An old row with no matching append, or an append whose batch has no answer, throws `UpcasterError` `UNMAPPED_DECISION`. The upcaster never invents a fact id or a role, and `telar status` lists the case under `pinned cases` with the reason.

## Why

Without an upcaster, a guild release that adds a required field strands every open case of that protocol on its old version. Engine defaults are not enough: an outcome already in `accepted` after an `AlreadyMet` result would get `resultKind: "built"` and take the merge path. The decisions reshape needs the answer fact of each row, which only the trail holds.

## Consequences

- A later change to a protocol's data shape ships with an upcaster that fills the new fields, or accepts that open cases of that protocol stay pinned.
- The decisions query keeps its branch for old rows, because old `case-data-recorded` facts stay on the trail.
- The scenarios `guild/story-12-upcast-moves-an-already-met-outcome-and-accept-releases-it` and `guild/story-3-upcast-maps-old-decision-rows-keeping-who-and-which-answer` prove both moves. Their mutants, without the upcaster, leave the case pinned.
- `guild/story-12-already-met-outcome-upcast-out-of-merge-requested` proves the exit from `merge-requested`. Its mutant, without the step, leaves the outcome in `merge-requested`.

## Amended

Successor: [ADR 0106](0106-escalation-and-consult-upcasters-and-upcaster-ci-check.md).

Adds `guild/upcaster/escalation/1` and `guild/upcaster/consult/1`, consolidates registration into `GUILD_UPCASTERS`, and enforces upcasters for new required protocol data fields in `just lint` via `lint/check-upcasters.ts` and `lint/protocol-data-baseline.json`.

## Status

Amended
