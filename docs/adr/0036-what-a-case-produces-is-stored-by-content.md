# What a case produces is stored by content

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 79.

On 2026-11-27 the User (Aitor) chose that files a case produces go to `blobs/` under their content hash, and facts reference them by hash, over storing files inside facts or at paths that can change. The store is a plugin, and it is cleaned by references and retention.

A fact then stays small and its file cannot change under it, and a backup is the trail plus the blobs ([ADR 0035](0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md)).
