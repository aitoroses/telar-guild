# guild

Our way of working, as an installation of telar: the roles, kinds of work and protocols of operator, its world (this Mac, a sandbox), the judgment files of its roles, and the scenarios that prove it. telar, the engine, lives in `../telar-proto` and is a dependency (`link:` while we discover).

Guild is the name of this installation, not a word of telar: telar says installation.

## Where things are

| Need                                 | Open                                                         |
| ------------------------------------ | ------------------------------------------------------------ |
| Our spec: roles, classes, protocols  | `spec/` (`operator.ts`, `first.ts`, `team.ts`, `sandbox.ts`) |
| Our world: runtimes, actions, checks | `hosts/`                                                     |
| How each role judges                 | `roles/`                                                     |
| What must hold                       | `scenarios/`, with `mistakes.ts`, which must not compile     |
| The engine and its words             | `../telar-proto` (`GLOSSARY.md`, `op/`)                      |
| Where we are going                   | the map: https://github.com/aitoroses/telar-proto/issues/1   |

## Rules

- `just check` is the gate. telar-proto's `just check` runs these scenarios too: this installation is telar's first conformance client.
- Something here that needs a change in telar's core goes to the map as a ticket before it is made.
- A change of behaviour comes with a scenario that shows it.
- Never an agent as co-author.
