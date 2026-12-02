import type { WorkspaceCacheFile } from "./schema.ts";

/**
 * Concurrency-safe Cargo target directory cache shared across seat worktrees.
 * Materialized under `roots/workspaces/.cargo/config.toml` so git worktrees stay clean
 * and compiled artifacts persist in `roots/cache/<repo>/cargo-target`.
 */
export function cargoTargetCache(): WorkspaceCacheFile {
  return Object.freeze({
    path: ".cargo/config.toml",
    content: '[build]\ntarget-dir = "{{cache}}/cargo-target"\n',
  });
}

/**
 * Concurrency-safe pnpm content-addressable store shared across seat worktrees.
 * Materialized under `roots/workspaces/.npmrc` so git worktrees stay clean
 * and downloaded packages persist in `roots/cache/<repo>/pnpm-store`.
 */
export function pnpmStoreCache(): WorkspaceCacheFile {
  return Object.freeze({
    path: ".npmrc",
    content: "store-dir={{cache}}/pnpm-store\n",
  });
}
