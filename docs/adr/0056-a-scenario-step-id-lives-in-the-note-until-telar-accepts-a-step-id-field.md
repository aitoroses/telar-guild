# A scenario step id lives in the note until telar accepts a step id field

2026-11-29 · gardening after R5: [telar-guild#66](https://github.com/aitoroses/telar-guild/pull/66), [telar-guild#67](https://github.com/aitoroses/telar-guild/pull/67); [ADR 0041](0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md).

On 2026-11-29 the maintainer chose that a scenario step carries its step id as a leading `[id:<step-id>]` prefix in `step.note` until `telar.scenario/1` adds a first-class `id` field on steps.

## Why

The pinned `telar.scenario.v1.schema.json` defines a step as `{ note, input, bind, expect }` with `additionalProperties: false`, so `note` is the only place a step id can live without changing the wire schema. Probes address steps by id instead of positional index, which survives step insertions. Prefixing the bracket with `id:` keeps a hand-written prose note that starts with `[x]` from parsing as an id or colliding in the duplicate check.

## One-place move when telar adds `step.id`

Moving to a first-class `id` field touches one module file and two small files:

- `modules/scenarios/lib/builder.ts`: `formatStepNote` and `mkStep` (write `step.id` instead of prefixing `note`), `stepIdOf` and `rewriteScopedStep` (read `step.id` instead of matching `STEP_NOTE_RE`), and `validateScenarioStepIds` (delete once telar itself refuses duplicate step ids, per [ADR 0041](0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)).
- `scenarios/config/01-multi-repo-project.scenario.json`: move the two `"note": "[id:...]"` lines to `"id": "..."`.
- `modules/scenarios/tests/config-scenarios.test.ts`: decode `id: Schema.String` instead of `note: Schema.String` in `StepSchema`.

Every other caller addresses steps through `stepIdOf` or `stepById`.

## Consequences

- Every builder-emitted step starts its `note` with `[id:<step-id>]`, followed by a space and any human note.
- Hand-written notes without `[id:...]` carry no step id and are ignored by duplicate-id validation.
- When the pinned telar binary accepts `step.id` and rejects duplicates, `validateScenarioStepIds` is deleted ([ADR 0041](0041-guild-calls-the-pinned-telar-binary-and-never-re-implements-a-check.md)).

## Status

Accepted
