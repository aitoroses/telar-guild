# Guild on the ideal experience: escalation target, build slot, and generic wait

2026-12-09 · outcome c-000840 (parent c-000835), on top of telar 5.0.0 (`c-000836`).

telar 5.0.0 ships generic case waits (`telar wait`), protocol `display` titles and one-line `guide` strings, concurrency `slots` with re-entry priority, and host-level stuck-case escalation (`seating.onStuckRole`). Guild previously carried per-shape `Await` variants, 16+ `awaiting*` states, `modules/protocols/lib/await.ts`, and prose wait instructions across briefs and skills, had no concurrency cap on builds, and left stuck cases silent on the host.

- **Delete per-shape `Await` and prose waits.** `modules/protocols/lib/await.ts`, every `Await` and `CancelAwait` variant, every `awaiting*` state, `awaits`/`awaitReason`/`awaitFrom` fields, `FOREGROUND_CHECKS_RULE`, and prose wait rules in role guides and `skills/guild/SKILL.md` are removed. Every role parks an owed debt on another case with `telar wait <case> --on <case>... --reason "..."` (or `--check <check> --args <json>`), which checks target validity and wait cycles at write time and clears automatically when the targets settle or when an answer moves the case. Existing `outcome`, `escalation`, `consult`, `reading`, and `delegation` upcasters strip retired `awaits`/`awaitReason`/`awaitFrom` fields so live trails adopt cleanly. Root conversations keep `Hold` ([ADR 0102](0102-a-held-note-waits-on-the-trail-for-the-cases-it-names.md)).
- **Keep `outcome-design` tagged as `Design`.** Removing `Await` leaves `outcome-design` as a single-variant tagged union `t.tagged("Design", design)`, preserving compatibility with existing proofs and callers that pass `_tag: "Design"`.
- **Declare `onStuckRole: "chief-of-staff"`.** `DEFAULT_GUILD_SEATING` sets `onStuckRole: "chief-of-staff"`, so telar delivers `stuck-notice` to the chief of staff whenever a seat stalls on a case.
- **Declare `display` and one-line `guide` on every guild protocol.** `area`, `conversation`, `escalation`, `delegation`, `hold`, `outcome`, `consult`, and `reading` each declare `display: { title, fields }` and a single-line `guide`, so `telar show` and `telar cases` display human-readable titles and fields without bespoke queries.
- **Optional `slots.build` concurrency cap with reopen priority.** `GuildHostConfigInput` accepts optional `slots?: { readonly build?: number }` (validated as a positive integer and projected to `roster.slots`). `outcome` declares `slots: { build: ["proving", "building", "consulting"] }` and gates build entry (`going -> proving` and `going -> building`) and reopen entry (`reopening -> building`, plus `extra-reopen-resume-build` and `extra-reopen-round`) on `slot("build")`. All reopen steps (`reopen`, `reopen-merging`, `reopen-ci-failed`, `reopen-merge-requested`, `reopen-main-failed`) land in `"reopening"`, an automatic `"system"` state that takes `resume-reopened` (`reopening -> building`, `needs: [slot("build")]`). Because a reopened case has already visited the `build` slot, telar's slot scheduler prioritizes it ahead of new outcomes waiting in `"going"`. When `slots.build` is omitted, concurrency is unlimited and `reopening -> building` runs immediately in the same pass. `reopen-rate` in `modules/queries/lib/works.ts` counts both `reading -> building` (historical trails) and `reading -> reopening`.
- **Module-seam hygiene and runner capability typing.** `lint/module-seams.mjs` adds `no-process-outside-runner` rejecting `child_process`, `os`, and `worker_threads` imports in `modules/*` outside `modules/world/runners/` and tests (with a single `.oxlintrc.json` override for the CI/test-only binary resolver `modules/primitives/lib/telar-pin.ts`). `modules/world/runners/bb-cli.ts` and `bb-wake-routed.ts` replace the bare compaction boolean with a typed `ProviderCaps` interface (`{ readonly compaction?: boolean }`).

## Why

Maintaining per-protocol `Await` variants, states, escape hatches, and upcasters duplicated a generic engine concern across five protocols and left every new debt shape fragile. Moving waits into `telar wait` deletes hundreds of lines of spec boilerplate and gains write-time cycle detection. Routing reopens through a `"reopening"` system state keeps lead `Reopen` answers unblocked when all build slots are full while letting telar's `slot_visits` re-entry priority put reopened work back into `building` ahead of new outcomes in `"going"`.

## Consequences

- [ADR 0098](0098-a-builder-that-waits-on-another-case-answers-await.md), [ADR 0105](0105-a-consult-or-escalation-that-waits-on-another-case-answers-await.md), and [ADR 0108](0108-a-debt-held-for-another-case-is-an-await-on-the-trail.md) are superseded.
- `escalation` and `conversation` share `talking-answer` again; `escalation-talking-answer` is removed.
- Any seat can wait on any case with `telar wait`, and cycles are refused at write time.
- Teams can cap concurrent builds in `telar.config.ts` with `slots: { build: <n> }` or omit `slots` for unlimited concurrency.
- Stuck cases automatically notify `chief-of-staff`.

## Status

Accepted
