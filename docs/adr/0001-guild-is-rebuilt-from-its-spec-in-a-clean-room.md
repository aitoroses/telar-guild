# guild is rebuilt from its spec in a clean room

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 1, 3, 4, 73 and 75.

On 2026-11-27 the User (Aitor) chose to design guild from first principles, in telar's words, over porting operator, the way of working guild succeeds. operator works, but its rules live in prose restated in several places and its coordinating layers were redefined four times, each change leaving patch rules behind. So operator is evidence, not a template, and each of its mechanisms must earn its place again (decision 3).

Nothing from operator enters this repository except evidence that has already been distilled: what operator learned, the garden research, the inventory of travelling texts, the decisions on telar-proto#29 and the spec ([telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1)). The work goes in this order (decision 75):

1. tag the discovery tree `v0-discovery` and start `main` empty;
2. the configuration schema and its presets;
3. protocols, messages and judgments as data;
4. every user story of the spec as a scenario in `telar.scenario/1` form, which is guild's executable spec before the engine exists;
5. the engine (telar, in Rust) is built to pass them, with telar-proto only as a reference runner while porting;
6. a pilot on a real project ([ADR 0034](0034-migration-is-a-pilot-not-a-process-shadow.md)).

Prototypes live on `prototype/*` branches and never merge.

guild is private, but written ready for the User's teams: agnostic, encoding the way of working, with every personal setting kept apart (decision 4, [ADR 0002](0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md)).

guild is done when a real project goes from order to production on guild and telar without operator, the User works only from guild, and its bb projection reads perfectly. Then operator is archived (decision 1).

## Status

Amended

## Superseded

Successor: [ADR 0032](0032-three-levels-of-proof.md).

Decision 73 planned to start before the scenario format was settled: the configuration schema and its validator; a tracer-bullet scenario (conversation → outcome → scripted build and readings → merge → seen → closed) written with a small TypeScript API that emits the scenario as data; and a first recording from the desk's data adapter. Decision 75 supersedes only the recording step: replay records guild's own trails instead ([ADR 0032](0032-three-levels-of-proof.md)). The scenario format was settled as `telar.scenario/1` ([ADR 0033](0033-every-scenario-starts-from-a-configuration.md)), and the build cut the tracer bullet into slices ([ADR 0049](0049-the-build-goes-in-vertical-slices-each-green-in-telars-runner.md)).
