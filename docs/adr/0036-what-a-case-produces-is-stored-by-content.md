# What a case produces is stored by content

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 79.

On 2026-11-27 the User (Aitor) chose that files a case produces go to `blobs/` under their content hash, and facts reference them by hash. The store is a plugin, and it is cleaned by references and retention.

A backup is the trail plus the blobs ([ADR 0035](0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md)).

## Status

Superseded

## Superseded

Successor: [ADR 0076](0076-guild-owns-bb-its-roles-and-the-worktrees-and-the-home-repo-is-personal.md).

The trail stores no files (W70, revised by W71 H; [telar ADR 0051](https://github.com/aitoroses/telar/blob/main/docs/adr/0051-telar-is-generic-the-boundary-with-installations-and-the-home-repo.md) §10). What a case produces and must keep is a pushed commit, a pull request, a URL or a file under `share/<inst>/artifacts/<case>/`, and the trail names it with a ref. A ref is a claim, not a guarantee: nothing is stored by content, and there is no `blobs/` store to clean.
