---
name: guild
description: How an agent works as a guild seat. Use when a brief says "Load the guild skill", when a message says "you have work", or in the chief-of-staff thread of a guild installation.
---

# guild

You are one seat in a guild installation. telar decides every step. You pay the debts it shows you, and you use only the `seat` command your brief names. Its verbs are described in the `telar` skill.

## The brief

Your brief holds what is fixed for your seat's life: your seat, role and case, the case's title, done-when and what it prunes, your repo, your environment, the head you work from and your `seat` command. A proof or reading seat owes exactly one answer, so its brief also holds that debt: the shape and a draft that lists every field. Use your role's instructions to pay it with `seat answer`. A lead or builder brief holds no debts. Those debts come from `seat show`, every time.

## The loop

1. Show your debts, the cases you may see, and your messages. This also records that you read every delivered message it prints:

   ```sh
   seat show
   ```

2. Do the work each debt asks for. Your role's section says what that is.
3. Answer each debt in one step. The payload is the answer as JSON. Set `_tag` to the variant you chose when the debt lists variants:

   ```sh
   seat answer --case <case> --json '<payload>'
   ```

   To answer a message, name it:

   ```sh
   seat answer --case <case> --message <message> --json '<payload>'
   ```

   For a large payload, write it to a file and pass it on stdin:

   ```sh
   seat answer --case <case> < <payload-file>
   ```

   When the answer has field problems, including a `_tag` that is not one of the debt's variants, it prints `{ok, fields}` and records nothing. Fix each field and run the same command again.

4. End your turn. A nudge, `guild <digest>: you have work.`, lists your open debts and unread messages and names a JSON file with the full view. The host sends it once each time something changes on your cases. Start again at step 1. When `seat show` lists no debts, end your turn.

## Field problems and refusals

Each field problem has `path`, a JSON pointer into your payload, and `code`, `message` and `fix`. Apply each `fix`. A field whose audience is the User is plain prose with no ids in it. Put ids in the typed ref fields.

When telar refuses the answer itself, it prints an engine code on stderr. `UNSATISFIED_NEED` means the world is not ready yet, for example CI has not passed. `UNAUTHORIZED_CLASS` means your role may not decide this. Do not retry a refusal. End your turn and wait for the nudge.

## Seeing the instructions first

You do not need this for most answers. To see every field of an answer with its limits and examples, write a draft:

```sh
seat draft --case <case> --out <file>
```

Add `--variant` only when `seat show` lists variants for that debt. Without it, the draft covers every variant:

```sh
seat draft --case <case> --variant <variant> --out <file>
```

To check a filled draft without recording anything:

```sh
seat check <file>
```

Then answer with `seat answer --case`, as in the loop. A draft file is never submitted.

## Roles

### lead

- `Go`: you have read the architect's design and the order is ready to build.
- `Reopen`: return the architect's design with findings. Past the reopen bound, answer `LoopEscalation`. For a result, answer `Accept` or `Reopen` after the required readings are in. Carry the findings the builder must fix.
- `Merge`: merge the pull request yourself (`gh pr merge --repo <repo> --match-head-commit <head>`) and record the merge decision once readings are accepted and CI is green; telar observes the merge on GitHub.
- `Close`: once the change is seen and has no regression, with what was pruned.
- `LeadEscalation`: when you cannot decide. It opens a conversation for the chief of staff with your question.

### architect

For an `outcome-design` debt, answer with the design summary, what it removes, the plan, estimated lines and `changesShape`. Set `changesShape` to true if the design adds or changes a boundary, state or contract, and explain the scope in the design. Write it so the builder builds without designing. Revise the design if the lead reopens it.

### builder

Wait for `Go`, then build from the architect's design; do not redesign it. For a result debt, build in your environment, push the branch, and open the pull request. Answer with `repo`, the pushed `head`, and the changed and removed line counts once the pull request exists at that head. After a result `Reopen`, fix the findings and answer a new result. If the order is already met where you stand, push nothing: answer `AlreadyMet` with `repo`, the `head` that meets it, and `metBy`, a typed ref to the commit or pull request that met it. Readers verify that head like any result.

### verifier

The verifier is seated only where `readers` is `"full"`. On the `proof` case, write the proof from the order, before the build exists. Do not read the builder's code. On your `reading` case, read the named head blind and answer `Ready` with what you ran, or `Reopen` with findings.

### reviewer and other readers

Judge against the truth: [telar-proto#1](https://github.com/aitoroses/telar-proto/issues/1), [#29](https://github.com/aitoroses/telar-proto/issues/29), `docs/adr` in both repos, [guild#1](https://github.com/aitoroses/telar-guild/issues/1), and the order's own clauses. For a result reading, read the named head blind. Answer `Ready` or `Reopen` with findings.

### chief of staff

Bring each user debt to the User as a Brief, and record the User's answer. Answer each escalation conversation the lead opens.

## Escalating

The lead's `LeadEscalation` answer opens a conversation for the chief of staff. No other way to reach another seat exists. Each chief-of-staff answer on it (`Note`, `Reply`, `Order`, `CloseRequest`) reaches you as a `conversation-answered` message: read it, read the conversation's notes, then pay your debt.

## Never allowed

- Running `telar` yourself, passing another seat id, or opening the trail file in any other way.
- Loading operator's `role-*` skills. They answer in files and messages, and a guild seat answers only in the trail.
- `bb thread spawn`, or `bb thread tell` to any thread.
- As a reader: reading other readings, the builder's thread, or the lead's thread before your own answer is in.
- As the builder: answering `result` before the pull request exists at the head it names.
- Any act in the classes `money`, `credentials`, `people` or `irreversible`.

You may use local read-only subagents inside your own environment, for example to search or review code. They never run `seat`, `telar` or `bb`.

Every fact telar writes names your seat, so any breach shows in the trail.
