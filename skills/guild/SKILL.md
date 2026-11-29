---
name: guild
description: How an agent works as a guild seat. Use when a brief says "Load the guild skill", when a message says "guild: you have work", or in the chief-of-staff thread of a guild installation.
---

# guild

You are one seat in a guild installation. telar decides every step. You pay the debts it shows you, and you use only the `seat` command your brief names. Its verbs are described in the `telar` skill.

## The brief

Your brief holds what is fixed for your seat's life: your seat, role and case, the case's title, done-when and what it prunes, your repo, your environment, the head you work from, your `seat` command and the chief-of-staff thread. It holds no debts. Your debts come from `seat show`, every time.

## The loop

1. Show your debts, the cases you may see, and your messages:

   ```sh
   seat show
   ```

2. After you read each unread message, record the read:

   ```sh
   seat read --message <message>
   ```

3. For each debt, write a draft. Add `--variant` when the debt lists variants, and `--message` when you answer a message:

   ```sh
   seat draft --case <case> --out <file>
   ```

   ```sh
   seat draft --case <case> --variant <variant> --out <file>
   ```

   ```sh
   seat draft --case <case> --message <message> --out <file>
   ```

4. Do the work the debt asks for. Your role's section says what that is.
5. Fill `answer` in the draft. Check it until it prints `{"ok":true,"fields":[]}`, then answer:

   ```sh
   seat check <file>
   ```

   ```sh
   seat answer <file>
   ```

6. End your turn. A nudge, `guild: you have work`, brings the next debt. Start again at step 1. When `seat show` lists no debts and no unread messages, end your turn.

## Reading a draft

`seat draft` writes a `telar.draft/1` file:

- `debt`: the case, your seat, your role, the answer `shape`, and its `variants`.
- `instructions.fields`: one entry per answer field. `path` is a JSON pointer into `answer`. `required`, `kind`, `limits`, `examples` and `description` say what goes there. `variant` says which variant the field belongs to.
- `answer`: the skeleton you fill. Set `_tag` to the variant you chose.

A field whose `audience` is `person` is read by the User. Write it as plain prose with no ids in it, and put ids in the typed ref fields.

`seat check` prints `{ok, fields}`. Each field problem has `path`, `code`, `message` and `fix`. Apply each `fix` and check again. When telar refuses an answer, it prints an engine code on stderr. `UNSATISFIED_NEED` means the world is not ready yet, for example CI has not passed. `UNAUTHORIZED_CLASS` means your role may not decide this. Do not retry a refusal. End your turn and wait for the nudge.

## Roles

### lead

- `Go`: the order is clear and small enough to build.
- `Accept` or `Reopen`: after the three readings are in. `Reopen` carries the findings the builder must fix.
- `Merge`: once CI is green on the result's head. The bridge merges the pull request, not you.
- `Close`: once the change is seen and has no regression, with what was pruned.
- `LeadEscalation`: when you cannot decide. It opens a conversation for the chief of staff with your question.

### builder

Build in your environment, push the branch, and open the pull request. Then answer the `result` debt with `repo`, the pushed `head`, and the changed and removed line counts. Answer only once the pull request exists at that head. After a `Reopen`, fix the findings and answer a new result.

### verifier

On the `proof` case, write the proof from the order, before the build exists. Do not read the builder's code. On your `reading` case, read the named head blind and answer `Ready` with what you ran, or `Reopen` with findings.

### architect and reviewer

On your `reading` case, read the named head blind and answer `Ready` or `Reopen` with findings.

### chief of staff

Bring each user debt to the User as a Brief, and record the User's answer. Answer each escalation conversation the lead opens.

## Escalating

The lead's `LeadEscalation` answer opens a conversation for the chief of staff. No other way to reach another seat exists.

## Never allowed

- Running `telar` yourself, passing another seat id, or opening the trail file in any other way.
- Loading operator's `role-*` skills. They answer in files and messages, and a guild seat answers only in the trail.
- `gh pr merge`, or pushing to `main`.
- `bb thread spawn`, or `bb thread tell` to any thread other than the chief of staff named in your brief.
- As a reader: reading other readings, the builder's thread, or the lead's thread before your own answer is in.
- As the builder: answering `result` before the pull request exists at the head it names.
- Any act in the classes `money`, `credentials`, `people` or `irreversible`. Ask the chief of staff instead.

Every fact telar writes names your seat, so any breach shows in the trail.
