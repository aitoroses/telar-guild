# The build goes in vertical slices, each green in telar's runner

2026-11-27 · build log, planning decisions.

On 2026-11-27 the User (Aitor) approved the build as tickets cut as vertical slices, each crossing engine and installation, rather than layers built one after another. The maintainer, running the build on the User's handover, then chose that each slice is green end to end in telar's runner. When a guild slice needs something the engine lacks, that engine part is its own ticket in telar, and it blocks the guild part.

The engine then grows with what guild asks of it. A slice that only compiles proves nothing, and an engine built ahead of its uses guesses at them.
