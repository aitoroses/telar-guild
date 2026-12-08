# Seat builds share the host's cores under nice

2026-12-08 · outcome c-000784 (design f-028590, go f-028643).

When two builder seats ran `just check`, Cargo builds, tests, or formal exploration at the same time on one host, each tool sized itself for the whole machine at default `nice = 0`. Combined load exceeded the core count and starved `telar host` and `bb` runner calls into timing out.

- **Per-seat CPU budget files under `roots/workspaces/<seat>/`.** On every wake of a project seat (fresh spawn, adoption, follow-up wake, and thread rotation), `guild/runner/bb/1` probes host core count via `getconf _NPROCESSORS_ONLN` (declared as `HOST_CPU_PROBE_GRANT` in `roster.grants["guild"].process`, failing soft to `4`), counts distinct active build seats (`builder` and `verifier`, including the waking seat if it holds one of those roles), and computes `usable = max(2, cores - max(2, floor(cores / 4)))`, `workers = max(2, floor(usable / max(2, activeBuildSeats)))`, and `nice = 10`. It idempotently writes two files outside the git worktree:
  - `<seat>/.cargo/config.toml` with `[build]` (`jobs = <w>`, `rustc-wrapper = "nice"`), `[target.'cfg(all())']` (`runner = ["nice", "-n", "10"]`), and `[env]` (`TELAR_EXPLORE_WORKERS`, `CARGO_BUILD_JOBS`, `RUST_TEST_THREADS`, `NEXTEST_TEST_THREADS`, `RAYON_NUM_THREADS`).
  - `<seat>/.telar-seat.env` exporting the same five variables plus `TELAR_SEAT_WORKERS` and `TELAR_NICE=10`.
- **Env propagation and prompt note.** The runner also passes the seven budget variables alongside `TELAR_SEAT` on `bb` process calls and appends a one-line budget note to the initial and rotated worktree prompts telling seats to source `../.telar-seat.env` and run heavy commands under `nice -n "${TELAR_NICE:-10}"`.
- **Scope and cleanup.** Non-project seats (`chief-of-staff`, `area`, `topic`) skip the `getconf` probe and write no budget files. Ending a project seat removes `<seat>/.cargo/config.toml`, `<seat>/.telar-seat.env`, and the empty `<seat>/.cargo` directory alongside `gitWorkspace.remove`, leaving the shared `roots/workspaces/.cargo/config.toml` untouched.
- **CI stays unthrottled.** Guild's own `vitest.config.ts`, `scripts/explore.sh`, and `justfile` (`test-ci`) read `../.telar-seat.env` only when it exists in the parent directory of a seat worktree. CI checkouts have no parent `.telar-seat.env` or seat `.cargo/config.toml` and keep full-machine defaults.

## Why

`bb thread spawn` and `bb thread tell` talk to `bb`'s host daemon over HTTP and carry no `--env` or `--nice` flag, so environment variables set on the `bb` CLI subprocess never reach the spawned agent thread or its child builds. QuickJS also exposes no `os.cpus()`, making `getconf _NPROCESSORS_ONLN` the portable POSIX probe on both macOS and Linux.

Placing `<seat>/.cargo/config.toml` directly above `<seat>/<repo>` governs every `cargo check`, `clippy`, `test`, `nextest`, and formal run automatically without repo or agent cooperation: Cargo merges it key-by-key above `roots/workspaces/.cargo/config.toml` (keeping `cargoTargetCache` `target-dir` intact), `rustc-wrapper = "nice"` is identical across seats so the shared `cargo-target` cache stays warm, and `target.'cfg(all())'.runner = ["nice", "-n", "10"]` nices compiled test and formal binaries. Pairing it with `<seat>/.telar-seat.env` covers non-Cargo tools (`vitest`, `just`, `explore.sh`) without adding team configuration fields or affecting CI. Reserving roughly a quarter of host cores (at least 2) and enforcing a minimum divisor of 2 guarantees that even a first builder leaves headroom before a second arrives mid-build.

## Consequences

- Two or more concurrent builders stay strictly below the host core count (with a floor of 2 workers per seat) and run builds, tests, and exploration at `nice +10`, keeping `telar host` and `bb` responsive.
- Worktrees stay clean (`git status` is unaffected) and the shared root `.cargo/config.toml` `target-dir` cache survives across seat lifecycles.
- Re-waking a project seat updates its budget files only when the computed share changes, and closing the seat removes both files cleanly.
- Proven by `modules/world/tests/bb-cpu.test.ts` and the outcome proof test for c-000784.

## Status

Accepted
