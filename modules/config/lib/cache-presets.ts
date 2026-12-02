import type { WorkspaceCacheFile } from "./schema.ts";

/**
 * Concurrency-safe Cargo target directory cache shared across seat worktrees.
 * Materialized under `roots/workspaces/.cargo/config.toml` (Cargo walks parent
 * directories above each worktree) so git worktrees stay clean and compiled
 * artifacts persist in `roots/cache/<repo>/cargo-target`.
 */
export function cargoTargetCache(): WorkspaceCacheFile {
  return Object.freeze({
    path: ".cargo/config.toml",
    content: '[build]\ntarget-dir = "{{cache}}/cargo-target"\n',
  });
}
