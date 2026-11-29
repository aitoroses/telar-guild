# Facts carry provenance, and external tables are joined, not copied

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 36.

On 2026-11-27 the User (Aitor) chose that every fact and measure carries its **provenance**: source, ref and method. Any number can then be traced and trusted.

Data that lives elsewhere (threads and turns of a client, pull requests, CI runs) is joined rather than copied. A source plugin declares a table and how to read it. The query layer materializes it on demand, and SQL joins it. The trail keeps only what is its own, so it stays small and current.

The existing bb plugin moves over as views. The User asked to keep this clean and simple.

## Status

Accepted
