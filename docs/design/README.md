# Milestone A Design — telar-guild

Design documents for Milestone A (tracer bullet) in `telar-guild`. Each document defines the data shapes (Effect 4 Schemas), module seams, contracts with `telar`, first scenarios, exclusions, and open questions before production code is written.

## Documents

- [T3: Scenario authoring kit](t3-scenario-kit.md) — TypeScript builder, pattern templates, `fast-check` generators, `telar.spec/1` compiler, `telar check scenario`, and user-story coverage verification.
- [T4: Configuration](t4-configuration.md) — `telar-guild-config` schema, composable project kinds, specificity resolution (`repo -> project -> area -> guild`), field-by-field validator, `n/a` never zero, and config assertions in scenarios (Stories 48–51).
- [T5: Tracer bullet — conversation -> outcome -> closed](t5-tracer-bullet.md) — `conversation` protocol (`open -> talking <-> waiting-on-you -> closing -> closed`), typed messages with logic-less templates, debts, answers, child `outcome` cases, roles, views, and scripted seats (Stories 1–7).

## Module Dependency Direction

```text
modules/config       (settings, presets, specificity resolver, validator)
   ▲
modules/messages     (typed refs, Brief, message kinds, logic-less templates)
   ▲
modules/protocols    (roles, classes, conversation, outcome, telar.spec/1 compiler)
   ▲
modules/scenarios    (telar.scenario/1 schema, builder, templates, generators, checker, story coverage)
```

Every module exposes one public surface (`modules/<name>/index.ts`), keeps internals under `modules/<name>/lib/`, and places tests in `modules/<name>/tests/` importing only through `index.ts` (enforced by `lint/module-seams.mjs`).

## Companion Engine Design

The shared wire schema (`telar.scenario.v1.schema.json`) and minimal Rust engine design live in `telar` under `docs/design/t2-minimal-engine.md`.
