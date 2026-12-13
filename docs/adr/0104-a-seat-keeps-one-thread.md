# A seat keeps one thread, compacted when idle, and its first prompt names every pending finding

2026-12-08 · outcome c-000630 (design f-023174, go f-023213), the User's order. Amends [ADR 0088](0088-a-seat-rotates-only-when-idle-past-its-cache-lifetime.md).

The bb runner moved a seat to a new thread, titled `<title> · r<n>`, every time the seat woke idle past its account's `cacheTtlMs`, and on a removed model or effort override. Each move lost the thread's context, and the runner also put threads in sections and left a scratch installation's project and threads behind. On c-000577 a rotated verifier's first prompt did not name the lead's pending proof findings, so it answered with the unchanged proof and spent the outcome's one `Reprove`.

- **Idle compacts the same thread.** The idle rule of ADR 0088 keeps its guard (a routed seat, not `continuing`, a thread that is not running a turn and shows), and its effect changes: the wake sends `bb thread tell <ref> --compact-first` with a compaction prompt. Same thread, no spawn, no archive.
- **A model or effort change updates in place.** `bb thread update` sets the new model or effort on the thread. A removed override sets the provider's default, read from `bb provider models`. When that read fails, the wake tells without the update and keeps the routed values, so the next wake retries.
- **Only an account change moves a seat.** Account failover, an account or provider switch, a route adoption and a `bb thread tell` failover spawn a new thread with exactly the seat's title, re-parent its children, and archive the old one. The holder counts these moves in `rotations`, which `telar status` shows.
- **No runner sections.** The runner creates no `bb` thread section, and a configuration that still sets the `section` option fails admission.
- **One bb project per installation.** The team's `project` option, or one idempotent `bb project create` named after the installation. When the team sets no `project`, ending the last seat deletes that project with its archived threads, once no unarchived thread is left in it. So `telar retire` leaves no `bb` project or thread of a scratch or quickstart installation.
- **Every first prompt names the pending findings.** A fresh spawn, an adopted spawn, a compaction and an account move each start a context. Their first prompt lists every `priorFindings`, `proofFindings` and `findings` entry on each case the seat owes on and on its open child cases, from the guild query `pending-findings`, for the debts telar names on the wake input.

## Why

Compaction keeps what a seat decided and costs one summary, where a fresh thread re-reads the repo and the trail. Only an account change has to leave the thread, because a thread is bound to its provider. A finding a seat no longer has in context is a finding it ignores, so the prompt names them instead of trusting the seat to look.

`pending-findings` lives with the runner in `modules/world`, because the module seams let `world` import neither `queries` nor `protocols`.

## Consequences

- An option to choose compact or rotate is left out. The maintainer compares a day of each on USD per seat-day and answer quality after release, and a follow-up order reverts if rotation is cheaper.
- The holder key `rotationCount` becomes `rotations`. A seat rotated before this release starts counting again from 0.
- The sections the runner already created on a host stay until the maintainer deletes them with `bb thread section delete`.
- The runner's process grants add `bb project delete` and `bb provider models`.

## Amended

Successor: [ADR 0128](0128-the-bb-runner-is-retired-in-steps.md).

The bb runner no longer compacts idle threads, updates model or effort in place, or moves seats between accounts.

## Status

Amended
