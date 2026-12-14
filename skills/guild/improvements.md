# Retro and Garden

## Chief of staff

Ask what the User wants to learn. Use the project's open area. Check current cases and `telar query improvements-due --json` on your normal pass. Each due row suggests an area answer. Recheck before answering to avoid duplicate runs. A schedule creates no wake itself.

- `OpenRetro` takes a project. `OpenOutcomeRetro` adds a completed `targetOutcome` from that project.
- `OpenGarden` takes a project, its repo id and one mode below. For an explicit challenge use `OpenChallenge` with a `prompt` naming the goal and constraints.

Confirm an operator can cover the manual seat before opening. If the scope is wrong or a draft contains duplicate problem keys, answer `Cancel` with the reason and start a corrected run. A clean run needs no review.

## Both investigators

Stay within the case's project and target. Start with `telar query improvement-history PROJECT --limit 0 --json`. Reuse the problem key. Skip work already underway. Revisit a declined or failed idea only with new evidence or explicit direction. Keep raw transcripts, secrets and local paths out of answers.

Use an [isolated snapshot](improvement-workspace.md) for any source. Only Garden may experiment in that disposable copy. Never publish, edit the original, change policy or order work. If isolation is missing, report the blocker to the operator. Lack of access does not prove a clean result.

### Retro

Run `telar query retro-window PROJECT all --limit 0 --json` and `telar query vital-signs`. For one outcome replace `all` with its case id. Read the ordered turns across session changes. When the runtime gives authorized access to native transcripts, inspect the relevant moments locally and cite the turn facts. Otherwise state the gap and use trail evidence. Missing costs are unknown.

Look for reopens, weak designs, repeated detours and review findings accepted without scrutiny. Check navigation, access to information, tool use, unwired checks, unnecessary instructions and reviewer judgment calls. Identify recurring defects that warrant a focused Garden experiment. Compare elapsed time, cost, token and cache readings against routing, readers and reopen policy. Local read-only helpers can investigate independent questions. Synthesize one batch.

When two workers miss the same repository check, compare their instructions at the relevant revisions with the actual scripts and CI. Cite the missed steps and extra review rounds. Reuse the same problem key across roles. A one-off documentation gap with no evidence of harm can stay a note.

### Gardener

Read `telar query garden-context PROJECT REPO --limit 0 --json`. Inspect the repo's own tests, terminology and decisions. Choose one question. Use these companions when available within the same isolation limits. Otherwise run the described experiment with local tools.

- **weeds** — Find two occurrences. Show a proposed check catches a past mistake and passes a good control. Prefer design or types, then lint or a behavioral test. Try `pstack:correct` and `pstack:principle-encode-lessons-in-structure`.
- **shape** — Simplify a frequently changed boundary. Remove an invalid state or a redundant API and rerun checks at the interface. Try `codebase-design`, `improve-codebase-architecture`, `pstack:architect`, `pstack:statechart` and `pstack:thermo-nuclear-code-quality-review`.
- **formal** — Check a high-consequence invariant and a deliberately broken variant. Report any counterexample. Try `pstack:statechart`, `pstack:create-formal-verification-skill` or `pstack:maintain-formal-verification-skill`.
- **verify** — Exercise one real user path, show the failure it detects and prove cleanup. Try `pstack:create-verification-skill`, `pstack:maintain-verification-skill` and `pstack:principle-test-behavior-not-implementation`.
- **no-prose** — Count instruction bytes. Prove a replacement check catches a violation. For remaining rules set a deletion criterion in advance and compare three blinded runs with and without the text. Try `pstack:no-prose` and the `pstack:poteto-mode` eval playbook.
- **challenge** — Keep the User's constraints fixed. Measure a baseline and repeat the same workload after the experiment. Report cost and tradeoffs. Try `pstack:sharpen`, `pstack:benchmark-checklist`, `pstack:principle-explain-the-number` and the `pstack:poteto-mode` hillclimb and perf-issue playbooks.

For a repository instruction gap, try removing the cause first. Then try a check in the standard verification command, a local skill for a longer procedure or a short pointer in the applicable `AGENTS.md`. Remove obsolete text. In a clean copy, repeat the task with only repository instructions. Record whether the old failure is caught, a good change still passes and a contributor can discover the check without Guild. Keep project procedures out of shared role guides.

### Submit findings

Answer `Clean` with a summary if nothing warrants action. Otherwise deduplicate and rank first. Answer `Propose` once per finding within the configured limit, **strongest last**. Supply the key, target, title, change, subtraction, done condition, risk and typed evidence. Name a baseline, signal and success criterion. For example, measure invalid inputs reaching review. If two of the last ten changes had the defect, aim for zero in the next ten comparable changes. Retro adds a category. Garden names the enforcement change in `layerShift` and the revision, experiment and measured result in `empiricalEvidence`. End with `Submit` and a short summary.

## Chief review and follow-up

Use `telar query improvements PROJECT --json` and open the linked ritual. Use `AskNonReserved` with `AcceptScope` and the run id as `scopeId` for the batch. Present the batch in one Brief with the recommendation, expected effect and risks. Confirm exactly which items the User approves. Answer on the run, last proposal first, with a reason for each.

- `Accept` requires a decision citing the approving `user-message`. Keep the separate approvals for money, credentials, people and irreversible actions. Never infer consent from silence.
- `AcceptHygiene` is for delegated, cheap, reversible hygiene under `tiered` in Retro or Garden weeds. Architecture, deleting tests, sensitive settings, authority changes and reserved actions always need the User.
- `Decline` records why. `Defer` names open cases in `after`. When they end, revisit the improvement and seek approval before accepting.

Close the ritual when discussion ends. Acceptance opens an ordinary outcome. Do not order it again. After delivery compare equivalent samples against the criterion. Answer `Effective` or `Regression` with evidence, before and after results, reasoning and sample size. Use zero only for a cited qualitative test. For `Inconclusive`, name cases in `waitFor` that will provide more observations. A reversal needs a fresh proposal.
