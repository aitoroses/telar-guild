# A change deletes what it replaces and a second way is a defect

User, 2026-11-29 · entropy rule.

Every change deletes what it replaces in the same pull request. A second way to do one thing is a defect, in code and in tooling.

The repository keeps one `just` surface matching project defaults (`check`, `fmt`, `fmt-check`, `hygiene`, `lint`, `test`, `typecheck`, `watch`). A new check is a step inside an existing recipe, never a new public recipe. `just hygiene` checks `just --summary` against `scripts/just-recipes-baseline.txt`, which may only shrink.

## Status

Accepted
