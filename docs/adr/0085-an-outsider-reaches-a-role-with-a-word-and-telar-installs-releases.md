# An outsider reaches a role with a word, and telar installs releases

2026-12-05 · User decision (2026-12-05, the lane-mistakes design: guild outcomes G1 and G2 and the guild rule rows).

An outsider is a person or outside agent with no runner-seated role: the User or the installation's maintainer. Until now an outsider reached a seat through the seat's stored thread id, copied from the seat holder's thread in `telar status`. That id changes whenever the seat's runner rotates its thread. telar 0.17.0 ships `telar send`, which records a message to a role on a case, and `telar upgrade`, which installs a telar release.

- **A word.** guild declares one message kind for an outsider, `word`, with the payload `{ brief: Brief }` ([ADR 0029](0029-every-text-a-person-reads-is-a-brief.md)). No protocol step needs it, so it never moves a case: it informs the role's seat and wakes it. Its ack is `none` ([ADR 0031](0031-each-message-kind-declares-its-ack.md)): an unread word already keeps the seat's nudge, and no `missed-ack` case opens. guild's send policy is unchanged, so a word to `user` is withheld. A Brief reaches the User only through its clarity step.
- **The maintainer is a manual role.** guild's default seating and the configuration doc seat `maintainer` with `manual: true`, beside `user`. The maintainer sends a word with `telar send <case> word.json --as maintainer`. The User sends as `user`.
- **No stored thread ids.** The chief of staff's guide and the guild skill no longer tell a seat to reach another installation's chief of staff through its stored thread id. Delegation is the `Delegate` child, and a word is `telar send`. `telar status` still shows the holder's thread for diagnosis.
- **One install path.** A guild release is installed in two steps. First, with the old guild import and lock unchanged, `telar upgrade <version>` installs the telar its bundle needs (the bundle's `telarVersion`). Then the import changes to the new release, followed by `telar update`, `telar check` and a host pass. guild adds no command of its own. A telar older than 0.17.0 has no `upgrade` verb, so it moves to 0.17.0 once through telar's checksum-verified install script, with the host stopped, then `telar check --all` and `telar replay`.
- **The rule rows.** guild's `AGENTS.md` carries four rows that cite this ADR: a word by `telar send`, never a stored thread id; background work a seat started outlives the seat's turn and wakes it; releases install with `telar upgrade` and `telar update` only; a claim carries its evidence.

## Why

A stored thread id breaks on rotation. Outcome 8 rotates long-lived roles after an idle hour, so it would break every hour instead of now and then. The trail keeps a message to a role on a case, and the host tells the seat's current thread, so the word survives rotation. A conversation answer fits new work for the chief of staff, but not an operational word to a seat on an existing case: it adds hops and a chief-of-staff turn and still reaches the seat only by someone's hand.

The install steps were done by hand. `telar upgrade` verifies the release and replays every instance before it swaps the binary, and the host re-executes itself, so one path covers telar and guild releases alike.

## Consequences

- Editing the guild import before the binary upgrade makes the upgrade's own `check --all` refuse with `LOCK_STALE`, so the configuration guide orders the binary first.
- A word with no seat yet for its role is delivered when a seat binds.
- A role that a runner seats cannot be sent as from outside: telar refuses it with `NOT_A_MANUAL_ROLE`.
- Background work outliving a turn is enforced by outcome 8's runner change; this ADR only adds its rule row.
- 2026-12-06: proven live on telar 0.21.0 and guild 0.21.0. A case-bound builder seat started a 1500 s background job and ended its turn owing, and the job's end woke it on the same thread 3 s after the job ended, with no thread stop and no rotation across two host rewakes before the job ended. Evidence: thread `thr_jdsj2zf2cp` (turn start at event seq 180), and the holder facts at trail seq 14391, 14434 and 14450 on case `c-000405`, which all name that thread.

## Status

Accepted
