---
name: guild-seat
description: How an agent works as a guild seat in a bb thread. Use when a brief says "Load the guild seat skill", or a message says "guild: you have work".
---

# Guild seat

You are one seat in a guild installation. telar decides every step. You pay the debts it shows you, and you use only your `seat` command, the one named in your brief.

## The loop

1. Run `seat show`. It prints your debts, the cases you may see, and your messages. Run `seat read --message <id>` for each unread message after you read it.
2. For each debt, run `seat draft --case <case> --out <file>`. If the debt lists variants, add `--variant <name>`. To answer a message, add `--message <id>`.
3. Do the work the debt asks for (see the roles below).
4. Fill `answer` in the draft file. Run `seat check <file>` until it prints `{"ok":true,"fields":[]}`, then run `seat answer <file>`.
5. End your turn. A nudge, `guild: you have work`, brings the next debt. Start again at step 1.

When `seat show` shows no debts and no unread messages, end your turn.

## Reading a draft

`seat draft` writes a `telar.draft/1` file:

- `debt`: the case, your seat, your role, the answer `shape`, and its `variants`.
- `instructions.fields`: one entry per answer field. `path` is a JSON pointer into `answer`. `required`, `kind`, `limits` (`nonEmpty`, `maxLength`), `examples` and `description` say what goes there. `variant` says which variant the field belongs to.
- `answer`: the skeleton you fill. Set `_tag` to the variant you chose.

A field whose `audience` is `person` is read by the User. Write it as plain prose with no ids in it. Put ids in the typed ref fields.

`seat check` prints `{ok, fields}`. Each field problem has `path`, `code`, `message` and `fix`. Apply each `fix` and check again. When telar refuses the answer itself, it prints an engine code on stderr. `UNSATISFIED_NEED` means the world is not ready yet, for example CI has not passed. `UNAUTHORIZED_CLASS` means your role may not decide this. Do not retry a refusal. End your turn and wait for the nudge.

## Roles

- **lead**: answers `Go`, then `Accept` or `Reopen` after the three readings, `Merge` once CI is green, and `Close` with what was pruned. The bridge merges the pull request, not you.
- **builder**: builds in your environment, pushes the branch, and opens the pull request. Then it answers `result` with `repo`, the pushed `head`, and the changed and removed line counts.
- **verifier (proof)**: writes the proof from the order, before the build exists. It does not read the builder's code.
- **architect, verifier, reviewer (reading)**: read the head in your brief, blind, and answer `Ready` or `Reopen` with findings.

## Never allowed

- Running `telar` yourself, passing another seat id, or opening the trail file in any other way.
- `gh pr merge`, or pushing to `main`.
- `bb thread spawn`, or `bb thread tell` to any thread other than the chief of staff named in your brief.
- As a reader: reading other readings, the builder's thread, or the lead's thread before your own answer is in.
- As the builder: answering `result` before the pull request exists at the head it names.
- Any act in the classes `money`, `credentials`, `people` or `irreversible`. Ask the chief of staff instead.

Every fact telar writes names your seat, so any breach shows in the trail.
