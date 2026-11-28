# Messages, the Brief, draft/check/answer, and send hooks

Every person-read text renders from a Brief via telar's `brief/2`, bare ids are refused by `prose/1` with a typed-ref fix, debt instructions come from answer-schema annotations, answers flow through `telar draft` / `check` / `answer`, and a team's `sendHook` gates messages and drafts via `hook:guild.send`.

## Sub-features

- `brief-renders` (Story 8): Brief renders to Markdown with titled evidence links.
- `bare-id-refused` (Story 9): bare ids and scheme tokens fail with `validator:telar.std/prose/1`; evidence-title newlines fail with `validator:telar.std/brief/2`.
- `schema-instructions` (Story 40): open debts carry field descriptions, audiences, limits, and variants.
- `draft-check-answer` (Story 41): `telar check` reports only failing fields without mutating the trail; `telar answer` records the valid answer and replays cleanly.
- `send-hook` (Story 39): `hook:guild.send` records `message-withheld` / `message-delivered` and gates fresh-process drafts with `--config`.
- `clarity-gate` (Story 42): an unclear Brief returns via `brief-returned` with the clarity rationale; a resubmitted Brief clears through a new `clarity` child and enforces `pendingDecisionClass`.

## How to get to it (user POV)

Run `$V gen` to generate Stories 8, 9, 40, 41, 39 and 42 under `.telar/verify/scenarios/core/`. Drive them with `$V drive`, then run `BIN=$(cat .telar/verify/telar-bin)` directly on a trail for `draft`, `check`, and `answer`.

## Driving it with verify.sh

Preconditions: `$V doctor` prints zero `FAIL` lines, `$V gen` has run, and `E=$($V evidence)` is set.

- **Stories 8, 9, 40, 41:** run `$V drive .telar/verify/scenarios/core/1{0,1,2,3}-*.scenario.json`. Confirm `message-recorded` in `$E/guild-story-8-brief-renders/facts.jsonl` holds rendered Markdown with `- [Migrate integration tests to v2](telar:pr/42)` and `message-delivered`.
- **Draft/check/answer on a real trail:** on a trail `$T` with an open `talking` debt, run `"$BIN" draft --trail "$T" --case "$C" --seat "$S" --out d.json`, break one field, run `"$BIN" check --trail "$T" d.json` (one failing field, fact count unchanged), fix it, run `"$BIN" answer --trail "$T" d.json`, and verify `"$BIN" scenario replay "$T"`.
- **Story 39 and `--config`:** run `$V drive .telar/verify/scenarios/core/14-story-39-send-hook-withholds.scenario.json`. `verify.sh` passes `--plugin guild --exec node --arg scripts/guild-config-plugin.ts --arg --config --arg "$E/guild-story-39-send-hook-withholds/config.json" --`. Confirm `message-withheld` for the reviewer seat and `message-delivered` for the lead seat. Pass the same `--plugin` and `--arg --config --arg <config.json>` flags to fresh-process `telar draft` and `telar check`.
- **Story 42 (`checking-brief` / `clarity`):** run `$V drive .telar/verify/scenarios/core/15-story-42-unclear-brief-returns.scenario.json`. Confirm `brief-returned` reaches `chief-of-staff` on `settled-missing`, resubmission opens a new `clarity` child, `settled-yes` delivers `ask-brief` to `user`, and `pendingDecisionClass` rejects `$cos` with `UNAUTHORIZED_CLASS`.

## Gotchas

- Without `--plugin guild`, `telar scenario run` exits 2 (`UNSUPPORTED`), while `telar draft` and `telar check` fail with `PLUGIN_REQUIRED`.
- Without `--arg --config --arg <path>`, a fresh plugin fails `hook:guild.send` with `MISSING_SEND_HOOK`.
- Stdout carries frames only; team hook Effect logs write to stderr.
