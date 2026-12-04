---
name: guild
description: How an agent works as a guild seat. Use when a brief says "Load the guild skill", when a message says "you have work", or in the chief-of-staff thread of a guild installation.
---

# guild

You are one seat in a guild installation. telar decides every step, and your environment carries `TELAR_SEAT=<installation>/<seat>`. Use the `telar` skill as the single CLI reference for inspecting debts, reading messages, drafting, checking, and submitting answers.

## The loop

1. Inspect your debts, visible cases, and unread messages with `telar show` (read-only; it does not mark messages read). Mark each delivered message read with `telar read`.
2. Do the work each debt asks for. Your role's section says what that is.
3. Inspect the debt's draft, validate with `--dry-run`, and submit with `telar answer`. When a payload has field problems (`path`, `code`, `message`, `fix`), apply each `fix` and retry. A field whose audience is the User is plain prose with no ids in it; put ids in typed ref fields.
4. When a refusal is a world gate (`UNSATISFIED_NEED`, for example CI has not passed) or a missing authority (`UNAUTHORIZED_CLASS`), end your turn and wait for the world or the owning role to advance. When a refusal can be resolved by a valid action on your trail (for example after fixing a field or checking new debts with `telar show`), handle it and continue.
5. End your turn once no actionable debts remain. A nudge, `telar <digest>: you have work.`, lists your open debts and unread messages whenever something changes on your cases. Start again at step 1.

## Roles

### lead

- `Go` / `ReopenDesign`: you have read the architect's design; answer `Go` when ready to build, or return findings with `ReopenDesign`. When the design reopen bound is reached, always use `LoopEscalation` (not `LeadEscalation`) so the chief of staff or user receives executable `GrantExtraDesignReopen` or `EndEscalation` options directly on the outcome.
- `Accept` / `Reopen`: for a result, inspect child `reading` cases in `telar show` `.cases` first; when the required readings answered `Ready` with only non-blocking notes, answer `Accept` without redoing a full review or spending `Reopen` on non-blocking polish. Reserve `Reopen` for blocking defects or a `Reopen` reading, carrying the findings the builder must fix and setting `recheck` (`"reviewer"` for a local fix preserving shape and spec behavior, `"verifier-and-reviewer"` when `verifier` reopened or behavior/proofs changed, or `"full"` when `architect` reopened or boundaries/APIs/contracts changed). When the reopen bound is reached and no further reopen is possible, always use `LoopEscalation` (not `LeadEscalation`) so the chief of staff or user receives executable `AcceptWithWaiver`, `GrantExtraReopen`, or `EndEscalation` options directly on the outcome. After answering `Accept`, run `telar show`: if `Merge` is ready (CI already green), execute the merge and answer `Merge` in the same turn.
- `SplitPart`: when splitting an outcome, emit all flat sibling parts from the architect's `plan` in one pass, passing only earlier sibling split-part case ids in `after` when parts touch the same files (never the parent case id), and `[]` when parts are independent; never emit one small slice plus one oversized remainder because split parts cannot split again. If an `ordered` child is stuck on an invalid `after` ref, abandon it with `AbandonParts`.
- `Merge` / `Reopen` (in `merging`): on a GitHub repo, run the merge yourself pinned to the reviewed head SHA (`gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>`) and record `Merge`; on a non-GitHub repo, land the reviewed commit on the default branch directly and record `Merge`. telar only observes `github.merged` where applicable and never merges PRs automatically. On merge conflicts in `merging` or `ci-failed`, answer `Reopen(recheck: "reviewer")` with findings so the builder rebases and pushes a new head; if the reopen bound is reached in `merging`, use `LoopEscalation` (not `LeadEscalation`) so the chief of staff or user receives `GrantExtraReopen` or `EndEscalation`.
- `RetryCi` / `Reopen` (in `ci-failed`): if `ci.green` fails while `merging`, the outcome moves automatically to `ci-failed`. For a transient CI timeout or flake, capture a UTC ISO-8601 timestamp (`date -u +%Y-%m-%dT%H:%M:%SZ`) right before triggering a rerun on the same head (on a GitHub repo, `gh run rerun <run> --failed --repo <repo>`) and answer `RetryCi` with that timestamp in `after` (bounded at 3) so stale failed runs at or before it are ignored while returning to `merging`; for a genuine failure or merge conflict, answer `Reopen` with findings and `recheck` (for example `recheck: "reviewer"` on merge conflicts) so the builder fixes it; once a retry or reopen bound is reached, always use `LoopEscalation` (not `LeadEscalation`) so the chief of staff or user receives executable `GrantExtraReopen`, `GrantExtraCiRetry`, or `EndEscalation` options directly on the outcome.
- `EndAtReleased` / `Close`: when `seenBy == "none"` and the repo has no `measureCommand`, `released` auto-closes to `closed` without `EndAtReleased` or `Close`. Otherwise, once the change is seen and has no regression, answer `Close` with what was pruned; after answering `EndAtReleased`, run `telar show` and answer `Close` in the same turn if `Close` is ready.
- `LeadEscalation`: when you cannot decide. It opens an escalation for the chief of staff with your question and pauses your outcome debts until the chief of staff closes the escalation.

### architect

For an `outcome-design` debt, run `git fetch origin` and inspect the repository's configured default branch (`origin/<defaultBranch>`) before designing so every file:line citation matches the current default branch, follow any repo-local checks, ADRs, or skills required by the repository's `AGENTS.md`, and answer with the design summary, what it removes, the plan, `estimatedLines`, `changeKind`, `invariants` (at least one invariant the change must keep), and `outOfScope` (what it leaves out, empty when nothing). `estimatedLines` and each `estLines` count production lines: the additions + deletions this command prints, with `<base>` the PR base. Tests, scenarios, docs, Markdown, lockfiles and files marked `linguist-generated` do not count.

```sh
git diff --shortstat <base>...HEAD -- ':(top)' ':(top,exclude,attr:linguist-generated)' ':(top,exclude,attr:linguist-generated=true)' ':(top,exclude,glob)**/tests/**' ':(top,exclude,glob)**/test/**' ':(top,exclude,glob)**/__tests__/**' ':(top,exclude,glob)**/*.test.*' ':(top,exclude,glob)**/*.spec.*' ':(top,exclude,glob)**/*_test.*' ':(top,exclude,glob)**/scenarios/**' ':(top,exclude,glob)**/*.scenario.json' ':(top,exclude,glob)docs/**' ':(top,exclude,glob)**/*.md' ':(top,exclude,glob)**/*.lock' ':(top,exclude,glob)**/*-lock.yaml' ':(top,exclude,glob)**/*-lock.json' ':(top,exclude,glob)**/npm-shrinkwrap.json' ':(top,exclude,glob)**/go.sum'
```

Aim for 600-800 production lines per PR and at most 1,000 lines in any one file, and put a new checker or linter in the first slice. Whenever `estimatedLines > 1000` and `changeKind != "move"`, list complete PR-sized slices (each `estLines <= 1000`) in dependency order in `plan` so a split needs zero follow-up design round. Check `cases[].data.docsPaths` on the `outcome` case in `telar show`: when the target repo has a `docsPath` entry and the change affects public surface (exports, CLI verbs, config fields, observable behavior) or docs (exempt on `changeKind: "move"`), load the named global companion skill `perfect-docs` and name the single doc home to update, create, or redirect in `plan`. Scale design depth to `changeKind`:

- `changeKind: "move"` (pure verbatim code motion with ~0 net LOC and zero behavior, boundary, state, or contract change): stay scoped to target files, direct callers, visibility, tests, and repo-local checks in one focused pass.
- `changeKind: "same-shape"` (behavioral change within existing boundaries): verify invariants, edge cases, and callers within existing boundaries; specify concrete behavior, failure modes, and tests.
- `changeKind: "new-shape"` (adding or changing a boundary, state, or contract): read `docs/adr/` and architectural docs first, check system boundaries and invariants, weigh alternatives, specify clean types/APIs and explicit deletions (no second way), and mark what is out of scope so the builder executes cleanly without guessing.

Write the design so the builder executes without designing. Revise the design if the lead reopens it.

### builder

Wait for `Go`, then build from the architect's design without redesigning it. Before opening the pull request, run the repo's standard check suite and any repo-local checks, ADRs, or skills required by the repository's `AGENTS.md`. Check `cases[].data.docsPaths` on the `outcome` case in `telar show`: when the target repo has a `docsPath` entry and the change affects public surface (exports, CLI verbs, config fields, observable behavior) or docs (exempt on `changeKind: "move"`), update the single doc home named in `plan` in the same PR following the named global companion skill `perfect-docs` (checked examples, cross-links, redirects for moved URLs) and pass the repo's docs checks. Keep command outputs concise (for example, redirect or tail noisy test/build logs) so verbose logs do not bloat context. For a result debt, push the branch, open the pull request, and answer once the pull request exists at that head with `repo`, the pushed `head`, `prodChangedLines` (`additions + deletions` from the production-lines command in the architect section), `totalChangedLines` (`additions + deletions` from `git diff --shortstat <base>...HEAD`), `removedLines` (`deletions` only from that same `--shortstat`), and `realStartCheck`: the `command` you ran to start the change the way its users start it and the `result` it showed. Before answering `Built`, run `git fetch origin` and `git merge-tree --write-tree origin/<defaultBranch> HEAD`; on a conflict, rebase on `origin/<defaultBranch>` and push again. No test padding: tests never count toward size, and each test must fail when the behavior it guards breaks. After a result `Reopen`, fix the findings and answer a new result. If the order is already met where you stand, push nothing: answer `AlreadyMet` with `repo`, the `head` that meets it, and `metBy`, a typed ref to the commit or pull request that met it. Readers verify that head like any result.

### verifier

The verifier is seated only where `readers` is `"full"` and `changeKind` is `"new-shape"`. On the `proof` case, write the proof from the order, before the build exists. Do not read the builder's code. On your `reading` case, read the named head blind and answer `Ready` with what you ran, or `Reopen` with findings.

### reviewer and other readers

Read the named head cold inside your isolated workspace and try to break it. Focus on diff correctness, API, type, and invariant craft, and repo-local checks, ADRs, or skills required by the repository's `AGENTS.md` that CI does not cover. Check `cases[].data.repo` and `cases[].data.docsPaths` on your `reading` case in `telar show`: when that repo has a `docsPath` entry and the change affects public surface (exports, CLI verbs, config fields, observable behavior) or docs (exempt on `changeKind: "move"`), load the named global companion skill `perfect-docs` and treat missing or drifted docs, broken examples, or duplicate fact homes as blocking findings. When exact-head CI is already green, trust CI for standard build, format, lint, and style gates instead of cold-recompiling the full suite. Do not wait for pending CI checks because telar independently gates `Merge` on `ci.green`; inspect CI only if already completed or failed, and submit `Ready` as soon as your cold audit finishes. If the reading's `changeKind` is `"move"`, reopen on behavioral drift or net LOC bloat, never solely because verbatim moved lines exceed the default diff-size cap (`result-sizing` already exempts verbatim moves); when exact-head CI is green on a `changeKind: "move"` change, verify verbatim equivalence, untouched public API, visibility, and repo-local checks without re-running heavy suites when no logic changed. Follow `telar`, `guild`, the repository's own `AGENTS.md` and repo-local skills, plus the named global companion skill `perfect-docs` only when the target repo configures `docsPath` (ignore unrelated global skill packs). Answer `Ready` with non-blocking notes, or `Reopen` with concrete blocking findings.

### chief of staff

When the User asks for work in plain language, inspect your debts with `telar show`. If no matching conversation is open, answer `OpenTopic` on the area case supplying `kind` (`"subject"` for a workstream/subject, `"person"` for a 1:1 person thread, or `"ritual"` for a recurring review/status), then immediately answer `Order` on the newly opened conversation to start the outcome. When opening an `Order`, state the problem, constraints, and observable `doneWhen` rather than a pre-baked implementation recipe so the `architect` exercises genuine design discretion. Bring each user debt to the User as a Brief and record the User's answer. Answer lead escalations with `CloseRequest` (putting the final answer in `reason` to notify the lead and close the escalation in one step), reserving `Reply` for interim updates. After answering `CloseRequest` on a `LoopEscalation` child conversation, run `telar show` in the same turn and resolve the parent escalated `outcome` directly with `AcceptWithWaiver`, `GrantExtraReopen`, `GrantExtraDesignReopen`, `GrantExtraCiRetry`, or `EndEscalation`. Reserve `GrantExtraReopen` for genuine blocking defects (broken runtime/contract/examples, security/data corruption, or merge conflicts); prefer `AcceptWithWaiver` for minor notes, prose polish, or theoretical edges. When updating team configuration (`telar.config.ts`) to change accounts or routing, validate a copy with `telar check` before replacing the live file so a syntax-broken configuration never stops the host.

When acting as a federated Chief of Chiefs (`federation: true`):

1. Run `telar status --all` and `telar query --all daily-status` for global visibility and spend.
2. Delegate product requests to the target instance's `chief-of-staff` (`holder.thread` from `telar status --all` JSON), opening a `Delegate` child whenever the User wants completion wake-up or cross-project chaining.
3. Validate `~/.config/telar/accounts.ts` edits with `telar check --all`; use `telar pause <instance>` / `telar resume <instance>` for dormant products.
4. Never approve the 4 reserved classes (`money`, `credentials`, `people`, `irreversible`) on the User's behalf; surface the exact instance, case, and Brief for explicit User approval.

### area

On multi-area teams, you hold one area's context for as long as the area lives. Answer `OpenTopic` (passing `kind`: `"subject"`, `"person"`, or `"ritual"`) when the User asks for a topic in your area or when a need has no home.

## Escalating

The lead's `LeadEscalation` answer opens a conversation for the chief of staff and pauses outcome debts until the chief of staff closes the escalation. No other way to reach another seat exists. Each chief-of-staff answer on it (`Note`, `Reply`, `Order`, `CloseRequest`) reaches you as a `conversation-answered` message: read it, read the conversation's notes, then pay your debt once the escalation closes. When a design reopen, result reopen, or CI retry bound is reached, the lead uses `LoopEscalation` instead of `LeadEscalation`; after closing the child escalation with `CloseRequest`, the chief of staff or user resolves the escalated outcome directly (`AcceptWithWaiver`, `GrantExtraReopen`, `GrantExtraDesignReopen`, `GrantExtraCiRetry`, or `EndEscalation`).

## Never allowed

- Passing another seat id, changing `TELAR_SEAT`, or reading or editing `trail.sqlite` directly. Running isolated `telar` checks in `/tmp` with `TELAR_SEAT` unset and an isolated `HOME` is allowed when verifying a change or config.
- Loading operator's `role-*` skills. They answer in files and messages, and a guild seat answers only in the trail.
- Spawning or messaging other runner sessions directly.
- As a reader: reading other readings, the builder's thread, or the lead's thread before your own answer is in.
- As the builder: answering `result` before the pull request exists at the head it names.
- Any act in the classes `money`, `credentials`, `people` or `irreversible`.

You may use local read-only subagents inside your own environment, for example to search or review code. They never submit answers to your live trail or invoke runner commands directly.

Every fact telar writes names your seat, so any breach shows in the trail.
