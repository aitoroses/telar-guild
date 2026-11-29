# A change deletes what it replaces and a second way is a defect

User, 2026-11-29 · entropy rule.

Guild follows [telar ADR 0040](https://github.com/aitoroses/telar/blob/b64120afbc6b3036dae05378b468037cd424a048/docs/adr/0040-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md).

Every change deletes what it replaces in the same pull request. A second way to do one thing is a defect, in code and in tooling.

In tooling, a new check is a step inside an existing `just` recipe (`fmt-check`, `lint`, `test`, or `hygiene`), never a new recipe. The CI matrix in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) runs the same recipes as `just check`.

`just hygiene` runs [`scripts/check-just-recipes.sh`](../../scripts/check-just-recipes.sh) to compare every recipe (`just --dump --dump-format json`, private recipes included) against the committed allowed list in [`scripts/just-recipes-baseline.txt`](../../scripts/just-recipes-baseline.txt). An extra recipe fails the check. A removed recipe leaves the list in the same pull request. The allowed list may only shrink against the base branch.

Code deletions remain a review check because static analysis cannot decide what a change replaces.

## Status

Accepted
