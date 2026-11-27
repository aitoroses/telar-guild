# Each message kind declares its ack

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 65.

On 2026-11-27 the User (Aitor) chose that the ack is declared and programmable, over a fixed delivery receipt.

- Each message kind, or protocol, declares its ack, resolved by specificity: none, read, an answer of shape `Ack` (understood, will-do, or cannot with a reason), or a shape of its own.
- It also declares a deadline (`within`) and a policy for a miss (`onMiss`).
- sent, delivered, read and acked are facts of the trail. The runtime plugin reports read when a seat's turn starts with the message in its context.
- std's default miss policy wakes the seat once more, then opens a case for the responsible role. It can be replaced.
- "cannot" returns the debt to its sender.
- Time to read and time to ack, by runtime, model and account, are queries with alerts.

## Why

The User's purpose, in the User's own words: to understand the guild better, including waits that should not happen. A message nobody read is invisible unless reading is a fact with a deadline.
