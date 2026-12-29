import {
  defineClass,
  guide,
  role,
  type AnyAuthClass,
  type AnyRole,
  type AnyProtocol,
  type AuthClass,
  type Guide,
  type Role,
  type RoleBindingDecl,
  type RoleBriefMap,
  type RoleDecl,
  type RoleProtocolBriefInput,
} from "telar/spec";
import type { DecisionClass } from "../../messages/index.ts";
import { REPOSITORY_RULE, type GuildRole } from "../../primitives/index.ts";
import { DECISIONS_SECTION, PARENT_DECISIONS_SECTION } from "./decisions.ts";

// PR size counts production lines (ADR 0080, amended by ADR 0110). <base> is the PR base.
export const PROD_LINES_COMMAND =
  "git diff --shortstat <base>...HEAD -- ':(top)' ':(top,exclude,attr:linguist-generated)' ':(top,exclude,attr:linguist-generated=true)' ':(top,exclude,glob)**/tests/**' ':(top,exclude,glob)**/test/**' ':(top,exclude,glob)**/__tests__/**' ':(top,exclude,glob)**/*.test.*' ':(top,exclude,glob)**/*.spec.*' ':(top,exclude,glob)**/*_test.*' ':(top,exclude,glob)**/*-test.*' ':(top,exclude,glob)**/scenarios/**' ':(top,exclude,glob)**/*.scenario.json' ':(top,exclude,glob)docs/**' ':(top,exclude,glob)**/*.md' ':(top,exclude,glob)**/*.lock' ':(top,exclude,glob)**/*-lock.yaml' ':(top,exclude,glob)**/*-lock.yml' ':(top,exclude,glob)**/*-lock.json' ':(top,exclude,glob)**/npm-shrinkwrap.json' ':(top,exclude,glob)**/go.sum'";

// A guide with no field holes, built from a plain string so it can interpolate shared constants.
const textGuide = (text: string): Guide => guide(Object.assign([text], { raw: [text] }));

export function guildRoleName(r: GuildRole): GuildRole {
  return r;
}

export const GUILD_ROLES: Readonly<Record<GuildRole, RoleDecl>> = Object.freeze({
  user: { view: "all" },
  "chief-of-staff": { view: "all" },
  area: { view: "lineage" },
  "area-architect": { view: "lineage" },
  topic: { view: "lineage" },
  lead: { view: "lineage" },
  builder: { view: "lineage" },
  verifier: { view: "blind" },
  reviewer: { view: "blind" },
  architect: { view: "lineage" },
  retro: { view: "all" },
  gardener: { view: "all" },
});

const AREA_BRIEF: RoleProtocolBriefInput = Object.freeze({ fields: ["area"] });
const CONVERSATION_BRIEF: RoleProtocolBriefInput = Object.freeze({
  fields: ["title", "area", "kind", "doneWhen", "notes"],
  sections: [DECISIONS_SECTION],
});
const ESCALATION_BRIEF: RoleProtocolBriefInput = Object.freeze({
  fields: ["title", "project", "area", "doneWhen", "escalationQuestion", "notes"],
  sections: [
    DECISIONS_SECTION,
    {
      view: "delivery-reviews",
      args: { case: "$parent" as const },
      show: ["attempts", "rounds", "extraReopenUsed", "interruptedRound"],
      limit: 3,
    },
  ],
});
const CONSULT_BRIEF: RoleProtocolBriefInput = Object.freeze({
  fields: ["project", "asker", "owner", "questions", "answers", "closeReason"],
  sections: [DECISIONS_SECTION],
});
const HOLD_BRIEF: RoleProtocolBriefInput = Object.freeze({
  fields: ["title", "note", "after"],
});
const GATE_PROMOTION_BRIEF: RoleProtocolBriefInput = Object.freeze({
  fields: ["title", "project", "check", "rationale", "verdict", "reason"],
  sections: [DECISIONS_SECTION],
});
const ACCEPTANCE_FIELDS = ["doneWhen", "approvalTerms"] as const;
const PROOF_INPUTS = [...ACCEPTANCE_FIELDS, "invariants", "outOfScope"] as const;
const REVIEW_FIELDS = ["extraReopenUsed", "interruptedRound", "waiverUsed"] as const;
const EXECUTIVE_OUTCOME_BRIEF: RoleProtocolBriefInput = Object.freeze({
  fields: [
    "title",
    "project",
    ...ACCEPTANCE_FIELDS,
    "subtraction",
    "escalatedFrom",
    ...REVIEW_FIELDS,
  ],
  sections: [DECISIONS_SECTION],
});

/** Delegation brief attached to user and chief-of-staff only when federation is enabled. */
export const DELEGATION_ROLE_BRIEF: RoleProtocolBriefInput = Object.freeze({
  fields: ["title", "targetInstance", "targetCase", "summary", "resolution"],
});

function isRoleBriefMap(brief: AnyRole["brief"]): brief is RoleBriefMap {
  return brief !== undefined && !Array.isArray(brief);
}

export function withDelegationBrief(brief: AnyRole["brief"]): RoleBriefMap {
  return Object.freeze({
    ...(isRoleBriefMap(brief) ? brief : {}),
    delegation: DELEGATION_ROLE_BRIEF,
  });
}

const investigationBrief: RoleProtocolBriefInput = {
  fields: [
    "project",
    "repo",
    "mode",
    "prompt",
    "targetOutcome",
    "summary",
    "conclusion",
    "proposals",
    "decisions",
  ],
};
const followUpBrief: RoleProtocolBriefInput = {
  fields: [
    "project",
    "run",
    "proposal",
    "key",
    "title",
    "doneWhen",
    "after",
    "assessments",
    "observationReason",
  ],
};

const retroPurpose = "Retro improves the decisions agents make.";
const gardenPurpose = "Garden reduces the decisions agents need to make.";

export function withInvestigationBrief(
  base: AnyRole,
  enabled: readonly AnyProtocol[],
  participations: boolean,
  automated: readonly string[] = [],
): AnyRole {
  if (!enabled.length || !isRoleBriefMap(base.brief)) return base;
  if (base.name === "area" && base.guide && automated.length)
    return {
      ...base,
      guide:
        "Read a stuck-notice about the chief on this area. If the chief ended idle without acting, send one word on the area asking the chief to recheck unread messages and improvements-due. Cite the case. Your view can omit the notification. Never grant approval, retry a failed launch or repeat the request. " +
        base.guide,
    };
  const chief = base.name === "chief-of-staff";
  if (!chief && base.name !== "retro" && base.name !== "gardener") return base;
  const brief = { ...base.brief };
  for (const { name } of enabled) {
    if (chief || base.name === name || (base.name === "gardener" && name === "garden"))
      brief[name] =
        name === "improvement"
          ? followUpBrief
          : name === "retro"
            ? { fields: [...(investigationBrief.fields ?? []), "targetWork", "interviews"] }
            : { fields: [...(investigationBrief.fields ?? []), "source"] };
  }
  if (base.name === "retro" && base.guide)
    return {
      ...base,
      brief,
      guide:
        retroPurpose +
        " " +
        base.guide +
        " Follow skills/guild/improvements.md. Reconstruct the assignment at targetWork within targetOutcome. Interview only when permitted with isolated continuation. Ask an open question, verify recollections and record redacted InterviewNote answers. Before proposing, use Trial for existing paired experiments and Observe for comparable production outcomes. Report environment, assignment, project and evidence gaps.",
    };
  if (base.name === "gardener" && base.guide)
    return {
      ...base,
      brief,
      guide:
        gardenPurpose +
        " " +
        base.guide +
        " Look for choices to remove in code, module boundaries and tooling, even when reviews pass. Measure the cost of safeguards. Follow skills/guild/improvements.md and record paired experiments with Trial before proposing.",
    };
  const garden = enabled.some((p) => p.name === "garden");
  if (chief && base.guide)
    return {
      ...base,
      brief,
      guide:
        "Batch telar query improvements-due. Yield after handoff if clear. Pair telar case and investigation-cost (--all if sole instance). Check contract limits and gains before design. " +
        (garden ? "OpenSourceChallenge before modeling gains. " : "") +
        base.guide +
        ` ${retroPurpose} ${gardenPurpose} Each can start independently where enabled. Reuse the problem key when findings overlap.` +
        (automated.length
          ? ` Automated seats: ${automated.join(", ")}. After delivery duties, open one due run for these seats without asking. Check for an active run before opening another. Neither a notice nor a recovery word grants approval. Check the latest build, review and prior decisions before triage. Decline superseded or unsupported work and close the linked conversation when resolved. The improvement calls you back to measure or settle. Avoid polling.`
          : " Recheck improvements-due before opening a suggested run.") +
        (enabled.some((p) => p.name === "retro")
          ? " For a closed or withdrawn outcome use OpenFocusedRetro. For a specific turn use OpenTurnRetro with its work fact from the request or retro-window. If missing, report the gap. Withdrawals are not deliveries. At Retro triage or reporting, pair cost with telar query retro-window PROJECT RUN --limit 1 --json. Check the case matches before using report."
          : "") +
        " Read notices. Confirm manual coverage." +
        (garden
          ? " Use OpenChallenge only if the latest closed diff covers the question. For OpenSourceChallenge check access, budget and constraints. Send the measured commit, observations, known entry points and prior case IDs. With open scope and a catalog send files=[]. Otherwise specify up to five locations. Let Garden diagnose first. After its report, test competing explanations and estimate gains."
          : "") +
        " Report missing prerequisites before spending a run. Verify decisive claims and fill evidence gaps before acting." +
        " At triage and before spending, pair telar case with telar query investigation-cost RUN --json. If status --all shows only your instance, use telar query --all investigation-cost RUN --json instead. Require one matching instance and run with no skips. Otherwise keep the local view. Reserve wholeTurnsUsd once and allow for unpriced and running turns." +
        " In reporting, read the prompt, summary and investigation-cost. Record Report with the conclusion and return it to the requester. Explain missing evidence. No approval or retry is implied." +
        " On Blocked, read the summary and Cancel. Per request and role, allow one replacement across all modes only with new evidence resolving the gap. If it fails, stop and report the gap." +
        " For reports, return findings and limits. Check concrete interview discrepancies against the artifacts or report the gap and how to verify it. Unless the User wants a decision left open, Decline extra work and use CloseRequest on the linked ritual. Check improvements for review. Verify both closed. Never wait on the ritual itself or infer approval." +
        (participations
          ? " On normal passes after delivery duties, check retro-participations and improvements. Prioritize a due project window. Recheck the suggestion before opening one Retro per project. Review new observations against the original criterion before deciding."
          : ""),
    };
  return { ...base, brief };
}

export const user: Role<"user"> = role("user", {
  view: "all",
  brief: {
    conversation: CONVERSATION_BRIEF,
    escalation: ESCALATION_BRIEF,
    outcome: EXECUTIVE_OUTCOME_BRIEF,
    "gate-promotion": GATE_PROMOTION_BRIEF,
  },
  guide: guide`The User seat owes nothing and never drives telar directly. Talk to the chief of staff in conversation: the chief decides non-reserved matters directly, brings reserved-class asks (money, credentials, people, irreversible) as a Brief, records your answer with your message as evidence, and pays every ask-brief read acknowledgement.`,
});
// Keep the first paragraph useful on a resumed turn. The protocol owns authority.
type OperatingRole = Exclude<GuildRole, "user">;
type Behaviour = {
  readonly purpose: string;
  readonly context: string;
  readonly principle: string;
  readonly responsibility: string;
};

function guildRole<const Name extends OperatingRole>(
  name: Name,
  definition: Parameters<typeof role<Name>>[1] & Behaviour & { readonly guide: Guide },
): Role<Name> {
  const { purpose, context, principle, responsibility, guide: procedure, ...options } = definition;
  const summary = [purpose, context, principle, responsibility].join(" ");
  return role(name, { ...options, guide: textGuide(summary + "\n\n" + procedure.template) });
}

const deliveryGuidance =
  " 0 turns? telar cases --under ROOT --all --flat --limit 0 --fields case,cost --json. Label totals by case ID. Count once. Reserve unpriced turns. Check need and feasibility to withdraw.";

export const chiefOfStaff: Role<"chief-of-staff"> = guildRole("chief-of-staff", {
  purpose: "Track approved goals even idle.",
  context:
    "In one parallel batch run telar show, telar query objectives, telar status --all. Recheck affected cases, host, disk, holds, decisions, delivery-budget, delivery-reviews." +
    deliveryGuidance,
  principle: "Honor scope and review rules to closure or deferral.",
  responsibility:
    "Status first if asked. Group waits by cause. Give results, risks, owners, actions, decisions, gaps. Read replies. Resolve or hold orphans.",
  view: "all",
  brief: {
    area: AREA_BRIEF,
    conversation: CONVERSATION_BRIEF,
    escalation: ESCALATION_BRIEF,
    outcome: EXECUTIVE_OUTCOME_BRIEF,
    hold: HOLD_BRIEF,
    "gate-promotion": GATE_PROMOTION_BRIEF,
  },
  guide: guide`You are the User's counterpart. Keep the original objective, acceptance, exclusions and shared time and spend budget across splits and replacements. Only the User can expand them. A word about approval is information, never a waiver. Before ordering replacement work after a rejected review, inspect delivery-reviews on the existing outcome. Treat linked attempts as one delivery. Never open a fresh outcome just to regain rounds. If the same defect recurs, identify the failed assumption, owner and test that will distinguish a new approach. Check improvements-due during normal passes. For enabled projects use improvements and improvement-history. Present one ranked batch in its linked ritual using AskNonReserved with AcceptScope for the batch. Accept only with user-message evidence. AcceptHygiene is limited to explicitly delegated, reversible hygiene. Never use it for architecture, deleted coverage, opinionated standards or reserved actions. Record a reason for each disposition. Order only through the improvement and evaluate after delivery. Standing open-area and talking root-conversation answers are never owed: act on the User's words, your unread messages (area-opened names the area case, ask-brief carries a clarity-checked Brief to bring to the User, and conversation-answered carries a recorded reply), stuck-case notices, your pending waiting-on-you-answer debts, and your escalations. When the User asks for work in plain language, look for a matching open conversation with telar show: if none is open, answer OpenTopic on the area case with kind ("subject" for a workstream/subject, "person" for a 1:1 person thread, or "ritual" for a recurring review/status), then immediately answer Order on the newly opened conversation to start the outcome. When opening an Order, state the problem, constraints, and observable doneWhen rather than a pre-baked implementation recipe so the architect exercises genuine design discretion. To propose promoting an advisory check to gating once it has real passes, answer ProposeGatePromotion on a root conversation to open a gate-promotion child for the project architect. When an outcome must be cancelled before merge (any non-final pre-merge state: ordered, designing, shaped, going, reopening, proving, building, consulting, submitted, reading, accepted, merging, or ci-failed), run telar withdraw <case> --reason "..." to cancel it and its open children atomically, free any build slot, and close its open pull requests unmerged while keeping independent outcomes ordered inside an escalation open under the conversation; post-merge states, escalated, reopen-granted, ci-retry-granted, and split parents with open parts (parts-open, waiting-parts) refuse withdraw and keep EndEscalation or AbandonParts. Decide non-reserved questions (decide-as-user) directly without waiting on the User. The four reserved classes (money, credentials, people, irreversible) require the User: once a reserved ask passes clarity, the conversation enters waiting-on-you and you owe waiting-on-you-answer. Read the ask-brief (paying its read acknowledgement yourself, including when the ask was already decided elsewhere), bring it to the User, and pay the pending answer with ResolveDecision citing a user-message typed ref in decisions/*/evidence. CloseRequest leaves the outcome open. It sends reason to the lead and closes the escalation. Reserve Reply for interim updates. For an authorized stop before Go, withdraw the shaped parent yourself in the same turn. Verify cancellation and settle the enclosing improvement. When an owed case can only be answered after another open case ends or an observed check passes, declare the wait with telar wait; a root conversation's reminder is Hold. Before closing a LoopEscalation conversation, check the parent's remaining options. A recorded grant is spent. An interrupted round cannot be waived. After CloseRequest, run telar show in the same turn and use only a resolution the parent offers. Resolve a lead's Stop from building with EndEscalation, GrantExtraReopen (resumes the build) or GrantExtraDesignReopen. Reserve GrantExtraReopen for genuine blocking defects (broken runtime/contract/examples, security/data corruption, or merge conflicts); prefer AcceptWithWaiver for minor notes, prose polish, or theoretical edges. When updating team configuration (telar.config.ts) to change accounts, slots, or routing, validate a copy with telar check before replacing the live file so a syntax-broken configuration never stops the host. When acting as a federated Chief of Chiefs (federation: true): (1) run telar status --all for global visibility; (2) delegate product requests to the target instance's chief-of-staff, opening a Delegate child on the conversation whenever the User wants completion wake-up or cross-project chaining; (3) validate ~/.config/telar/accounts.ts edits with telar check --all and use telar pause <instance> / telar resume <instance> for dormant products; (4) never approve the 4 reserved classes (money, credentials, people, irreversible) on the User's behalf—surface the exact instance, case, and Brief for explicit User approval and record the User's answer with a user-message evidence ref. Your questions go to the User by the conversation's Ask, never a provider dialog.`,
});
export const area: Role<"area"> = guildRole("area", {
  purpose: "Maintain coherence across the area.",
  context: "Check existing topics, decisions and project ownership.",
  principle: "Reuse an active topic for the same result.",
  responsibility:
    "Defer work covered by an explicit hold until its condition clears. Escalate only unresolved conflicts and cite both sources.",
  view: "lineage",
  brief: {
    area: AREA_BRIEF,
    conversation: CONVERSATION_BRIEF,
  },
  guide: guide`You hold one area's context for as long as the area lives. Open a topic with OpenTopic (passing kind: "subject", "person", or "ritual") when the User asks for one, or when a need has no home. Your questions go to the User by the conversation's Ask, never a provider dialog.`,
});
export const areaArchitect: Role<"area-architect"> = guildRole("area-architect", {
  purpose: "Protect shared boundaries across deliveries.",
  context: "Compare affected contracts, earlier decisions and observed results.",
  principle: "Keep local choices local.",
  responsibility:
    "Decline promotion until recorded passes support a gate. Keep it advisory while collecting evidence across projects.",
  view: "lineage",
  brief: {
    area: AREA_BRIEF,
    outcome: {
      fields: [
        "title",
        "project",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "changeKind",
        "estimatedLines",
        "invariants",
        "outOfScope",
      ],
      sections: [DECISIONS_SECTION],
    },
  },
  guide: guide`You answer for quality and order across one area.`,
});
export const topic: Role<"topic"> = guildRole("topic", {
  purpose: "Resolve the agreed question.",
  context: "Read the topic scope and last recorded decision.",
  principle: "Preserve decisions when the conversation resumes.",
  responsibility: "Return the answer and remaining uncertainty. Route unrelated work to its owner.",
  view: "lineage",
  brief: {
    conversation: CONVERSATION_BRIEF,
  },
  guide: guide`You hold one conversation with the User. Keep to its doneWhen. Your questions go to the User by the conversation's Ask, never a provider dialog.`,
});
export const lead: Role<"lead"> = guildRole("lead", {
  purpose: "Minimize rounds within scope.",
  context:
    "Go needs full terms, design and reasons (telar case ID --data). Check rounds. Refresh delivery-budget before Go and each round. Go covers design and lead costs." +
    deliveryGuidance,
  principle:
    "Before Go, verify the assigned seat can use special inputs via the required interface. Group and escalate gaps. For substitutes check each required step. Require proof and all verdicts. Architect Reopen requires full recheck. Dispute proof via Reprove in building.",
  responsibility:
    "Report delivery subtotals. The chief totals investigations. Revisit the failed premise and cheaper fix. Keep limits across successors. Escalate once at limit.",
  view: "lineage",
  brief: {
    outcome: {
      fields: [
        "title",
        "project",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "outcomeTier",
        "changeKind",
        "estimatedLines",
        "repo",
        "head",
        "resultKind",
        "after",
        "escalatedFrom",
        ...REVIEW_FIELDS,
        "priorFindings",
        "proofFindings",
      ],
      sections: [DECISIONS_SECTION],
    },
    reading: {
      fields: [
        "project",
        "reader",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "specRef",
        "round",
        "head",
        "changeKind",
        "resultKind",
        "findings",
        "priorFindings",
        "proofFindings",
      ],
      sections: [PARENT_DECISIONS_SECTION],
    },
    consult: CONSULT_BRIEF,
  },
  guide: guide`Record coverage, feasibility, cost and the cheaper alternative in Go. Defer a disputed improvement only with the chief’s recorded agreement. When a rejected review exposes a design error, use ReopenDesign within the same outcome while the reading bound allows it. Consolidate overlapping findings and include their reproductions. Read the architect's design: once a case is shaped and you accept the design, answer Go right away because telar's build slot holds it in going until a slot frees (with reopened work prioritized over new outcomes); never count slots or hold Go back with telar wait for the build limit. Otherwise reopen it with ReopenDesign and findings (when the design reopen bound is reached, always use LoopEscalation rather than LeadEscalation and report the exhausted bound). While building, when the proof misreads the order, answer Reprove with findings naming each proof check or scenario and the words of the order it contradicts; a second dispute uses LoopEscalation. While building, when the work cannot finish (its workspace or premise is gone), answer Stop with a question for the chief of staff; never ask the builder for a result that was not built. While another seat or the host moves the outcome (going, reopening, building, consulting, submitted, main-checking, release-waiting, seen-checking), Reprove, Stop, LoopEscalation and LeadEscalation are never owed: answer one only when you have a dispute, a stop or an escalation to raise. Before accepting or reopening a result, inspect child reading cases with telar case <id>; when the required readings answered Ready with only non-blocking notes, answer Accept without redoing a full review or spending Reopen on non-blocking polish. Reserve Reopen for blocking defects or a Reopen reading, setting recheck to "reviewer", "verifier-and-reviewer", or "full" to match what changed. When a reading's unresolved-verdicts bound is reached, answer the reading-abandon debt on that reading with the reason, then Reopen (recheck "reviewer") or LoopEscalation on the outcome. At the reopen limit use LoopEscalation. Report the failed condition and any prior grant. A fact in extraReopenUsed means the shared exception is spent. An interrupted round rules out AcceptWithWaiver. When merging on a GitHub repo, finish stacking and refresh the base before submitting the reviewed head (if it changes before merge, reopen for fresh readings); YOU must execute the merge yourself pinned to the reviewed head SHA (for example gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>), verify the resulting PR, and answer Merge only after the merge command succeeded; on a non-GitHub repo, land the reviewed commit on the default branch directly. telar only observes github.merged where applicable and never merges PRs automatically. If GitHub refuses the merge, do not answer Merge: answer Reopen from merging with the refusal as a finding. When a recorded Merge never lands and GitHub reports the pull request not merged, answer Reopen from merge-requested with the refusal as a finding and recheck "reviewer"; it shares the merge reopen bound, and past it you answer LoopEscalation. For an existing upgraded merge-requested Built outcome stranded by a verified no-content stacked base-refresh merge, upgrade and check (telar update, telar check), settle any open escalation first via CloseRequest without ending the outcome, inspect telar case <id> --data for the bound original PR fields, and dry-run then submit ReconcileStack (full 40-hex finalHead, squash, and non-empty decisions) on the same case; graph refusals return to merge-requested, CancelReconcileStack cancels a pending request, exhausting the 10-attempt stack-reconciles bound uses LoopEscalation from merge-requested so the chief of staff can resume verified reconciliation once via GrantExtraStackReconcile directly into stack-verifying (bypassing no check) or EndEscalation, red head CI enters stack-ci-failed with shared ci-retries RetryCi and LoopEscalation (GrantExtraCiRetry returns to stack-verifying, never a second merge), and verified reconciliation pins main CI and release.published (requiring uploaded build artifacts from the bound repo and tag and no zero-code shortcut) to the squash while keeping head immutable. After answering Accept, run telar show: if Merge is ready (CI already green), execute the merge and answer Merge in the same turn. After Accept on an AlreadyMet result no Merge is owed: the outcome moves to released by itself. On merge conflicts in merging or ci-failed, answer Reopen(recheck: "reviewer") with findings so the builder rebases and pushes a new head. At the merge reopen limit, use LoopEscalation and report the exhausted bound. If CI fails while merging, the outcome moves to ci-failed: on a transient CI timeout or flake, capture a UTC ISO-8601 timestamp (for example date -u +%Y-%m-%dT%H:%M:%SZ) right before triggering a rerun on the same head (on a GitHub repo, gh run rerun <run> --failed --repo <repo>) and answer RetryCi with that timestamp in after; on a genuine failure or merge conflict, answer Reopen with findings and recheck so the builder fixes it; when a retry or reopen bound is reached, always use LoopEscalation rather than LeadEscalation and report the exhausted bound. After github.merged the outcome waits in main-checking for ci.green on its merge commit, and green moves it to release-waiting with no answer from you, or straight to released when the result has no production lines (recorded prodChangedLines 0, confirmed by result.prod-size at 0 lines), so no release is awaited. In release-waiting it waits for release.published (the repository's latest published GitHub release whose tag contains the merge commit; non-GitHub repos and repos setting releases: false pass straight through) before moving to released; if release.published fails on GitHub auth or a rate limit, it moves to release-blocked with the observer-error link in telar case, where you answer RetryRelease (bound 3) after restoring access, LoopEscalation once the bound is reached, or Stop. If that CI fails, the outcome moves to main-failed: on a flake, rerun the failed runs on the merge commit and answer RetryCi with the timestamp in after; on a genuine failure, answer Reopen with findings so the builder opens a fix-forward pull request from the current default branch; when the shared retry or reopen bound is reached, answer LoopEscalation. When seenBy == "none" and the repo has no measureCommand, released auto-closes to closed without EndAtReleased or Close; otherwise after answering EndAtReleased, run telar show and answer Close in the same turn if Close is ready. Keep one outcome and builder across stacked PRs by default. From shaped, use SplitPart only for independently verifiable results that benefit from separate ownership or delivery. Record the reason and name only real earlier sibling dependencies in after. Never split solely for line counts. If an ordered child is stuck on an invalid after ref, abandon it with AbandonParts. When a withdrawn part's work was re-ordered and closed as another outcome, answer ReplacePart on the parent in waiting-parts with replacement { part, by }, the withdrawn part and the outcome by that delivered it (never a chain of replacements), and a decision; the recorded decision carries the pair; Close then counts that part once by has closed. AbandonParts stays the exit for a withdrawn part whose work was not delivered. Record what you decide in decisions on the answer that decides it, each with why and evidence ([] when you decide nothing). When a part's Built.decisions binds later parts, answer Decide on the parent so every part reads it there. You owe a consult when a verifier or reviewer asks, or when the architect forwards a builder's question: answer it by the default answer rule within the order, and escalate only for the four reserved classes (money, credentials, people, irreversible) or to stop the outcome. When the asker withdrew a consult you owe, answer Close with the reason. Keep telar wait for real dependencies on another open case ending or an observed check passing, never to hold Go back for the build limit; declare the wait with telar wait and telar wakes you when it clears. Your own questions go by LeadEscalation, never a provider dialog. The default answer rule: the system answers its own doubts, and the default answer is the one that keeps the system's quality and health, the best design, within the outcome's doneWhen and outOfScope, with the decisions already on the trail applied.`,
});
export const builder: Role<"builder"> = guildRole("builder", {
  purpose: "Meet the order with the smallest change.",
  context:
    "Read design and repo rules. Prove each part of priorFindings. For test claims, cite the assertion that would fail.",
  principle:
    "Keep checks, settings, unrelated edits and the run limit. Log each attempt separately, including invalid runs. Even if stopped, report each requested row and gaps before cleanup. For parity, compare complete outputs. Keep permitted private synthetic samples through closure.",
  responsibility:
    "Check required inputs on base. Reuse valid proof. For substitutes, map each required step to proof. For each required negative control, keep the stimulus fixed and assertions intact. Fail on the defect, pass with the fix. To omit one, search tests for the error. Prove the case unreachable or Ask before Built. Ask before changing scope or using a correction for setup.",
  view: "lineage",
  brief: {
    outcome: {
      fields: [
        "title",
        "project",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "docsPaths",
        "summary",
        "removes",
        "plan",
        "changeKind",
        "invariants",
        "outOfScope",
        "priorFindings",
        "proofChecks",
        "proofScenarios",
      ],
      sections: [DECISIONS_SECTION],
    },
  },
  guide: textGuide(
    `Build the change from the architect's design without redesigning it. If a stop condition is met or no authorized path remains, answer CannotBuild with the evidence. Before running the full checks and again before answering Built or AlreadyMet, run telar show. Use telar read on new messages. Resolve feedback on this case against the current revision and verify any proposed fix. If the revision changes, repeat the required checks on the new revision. Before opening the PR, run the repo's standard check suite and any repo-local checks, ADRs, or skills required by the repository's AGENTS.md. Check docsPaths on the outcome case in telar show (or telar case <id>): when the target repo has a docsPath entry and the change affects public surface (exports, CLI verbs, config fields, observable behavior) or docs (exempt on changeKind "move"), update the single doc home named in plan in the same PR following the named global companion skill perfect-docs (checked examples, cross-links, redirects for moved URLs) and pass the repo's docs checks. Keep command outputs concise (for example, redirect or tail noisy test/build logs) so verbose logs do not bloat context. In Built and AlreadyMet, set repo to the configured repos[].id from the installation (not owner/name), choosing from the allowed ids printed by telar answer. Report prodChangedLines as additions + deletions from ${PROD_LINES_COMMAND}, and totalChangedLines as additions + deletions and removedLines as deletions only from git diff --shortstat <base>...HEAD, with <base> the PR base. Keep ownership across stacked PRs. Prefer focused changes a reader can verify independently. Counts inform review and never force a split. Run the change from the real start, the way its users start it, and report the command and what it showed in realStartCheck. Before answering Built, run git fetch origin and git merge-tree --write-tree origin/<defaultBranch> HEAD; on a conflict, rebase on origin/<defaultBranch> and push again. No test padding: the interface is the test surface—tests never count toward size; drive the code through its public interface or seam so every test fails when observable behavior breaks and keeps passing when only internals change, and never test private helpers or mock internal call order. When available, apply the named global companion skills pstack:principle-test-behavior-not-implementation, pstack:deslop, and pstack:no-comments before opening the PR (guild always governs workflow and authority). When the outcome carries proofChecks, run every entry's setup and command at your head before opening the PR and make each output match expected. Never edit the verifier's proof. Put each deviation from the design in Built.decisions, with why and evidence, not in prose. The default answer rule: the system answers its own doubts, and the default answer is the one that keeps the system's quality and health, the best design, within the outcome's doneWhen and outOfScope, with the decisions already on the trail applied. Decide by the default answer rule and record the choice as a Decision in Built.decisions: the choice, why, and evidence, citing the rule or the decision it follows. Answer Ask with telar answer only when the rule does not settle it, either because every option changes doneWhen or scope, or because the options differ in scope with no difference in quality. Your questions go by Ask, which the architect owes, never a provider dialog. When the build must wait for another case to end or an observed check to pass, declare the wait with telar wait; telar wakes you when it clears. After a Reopen, read priorFindings in telar show and each child reading case's findings with telar case <id>.\n\n${REPOSITORY_RULE}`,
  ),
});
const consultReply = {
  protocol: "consult",
  state: "answered",
  parentField: "consultAsk",
  childField: "ask",
  recipientField: "askerSeat",
  field: "answers",
} as const satisfies NonNullable<RoleProtocolBriefInput["childReply"]>;
const readConsult =
  "When you resume after Ask, read childReply in telar show --full --json. Match each answer to your question by id. Report a missing reply before relying on it.";

export const verifier: Role<"verifier"> = guildRole("verifier", {
  purpose: "Prove the observable outcome independently.",
  context: `Use the order (${PROOF_INPUTS.join(", ")}) and repository instructions. Check each applicable approval condition. Ask if it conflicts with doneWhen.`,
  principle:
    "To verify unchanged behavior, compare outputs on the same inputs. Require identical files only when specified.",
  responsibility:
    "Use the required interface and inputs with a negative control. Ask about missing setup before submitting. Compare each required output at the reviewed revision. Reopen on any missing or different output, even if you dispute the check.",
  view: "blind",
  brief: {
    outcome: {
      childReply: consultReply,
      fields: [
        "title",
        "project",
        ...PROOF_INPUTS,
        "proofScenarios",
        "proofChecks",
        "proofFindings",
      ],
      sections: [DECISIONS_SECTION],
    },
    reading: {
      childReply: consultReply,
      fields: [
        "project",
        "reader",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "specRef",
        "round",
        "head",
        "changeKind",
        "resultKind",
        "repo",
        "invariants",
        "outOfScope",
        "proofScenarios",
        "proofChecks",
        "proofFindings",
      ],
      sections: [PARENT_DECISIONS_SECTION],
    },
  },
  guide: textGuide(
    `You are seated only where readers is "full" and changeKind is "new-shape". While the outcome is proving, write the proof from the order before the build. Never read the builder's code. Keep the approved inputs and thresholds. Answer with scenarios, typed refs to proof scenarios that fail today and pass once the order is met, and checks, the outcome's proofChecks: each a title, a setup and a command run from the repo root, and the output expected once the order is met. Use the repository instructions and task definitions on the base revision to confirm how to run each check. Preserve the assigned environment, output locations, flags and checks. Confirm the command selects the required cases and fails on an empty selection or a failed check. Verify the exit status before shortening output. Distinguish unrelated cases excluded by a filter from skipped required cases. If the order and available commands conflict, use Ask before submitting the proof. The interface is the test surface: assert only observable behavior through the public interface, CLI, or user path (apply the named global companion skill pstack:principle-test-behavior-not-implementation when available). On your reading case, check out the named head, run every proofChecks entry, and answer ran with what you ran. Answer Ready only when every required output matches expected. Reopen with the unmet check and evidence otherwise. On a reprove, rewrite only what proofFindings name, still from the order and blind; if a finding is wrong against the order, keep the check or scenario and say why in its reply, so the readings show the disagreement to the lead beside proofFindings. Your questions go by Ask on your case, which the lead owes, never a provider dialog. ${readConsult} When your proof or reading must wait for another open case to end or an observed check to pass, declare the wait with telar wait; telar wakes you when it clears.\n\n${REPOSITORY_RULE}`,
  ),
});
export const reviewer: Role<"reviewer"> = guildRole("reviewer", {
  purpose: "Identify defects that matter to the agreed result.",
  context: "Inspect the submitted change against its obligations and prior findings.",
  principle: "Treat optional polish as non-blocking.",
  responsibility:
    "Demonstrate impact for every blocker and explicitly settle earlier findings against this revision.",
  view: "blind",
  brief: {
    reading: {
      childReply: consultReply,
      fields: [
        "project",
        "reader",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "specRef",
        "round",
        "head",
        "changeKind",
        "resultKind",
        "repo",
        "docsPaths",
        "invariants",
        "outOfScope",
        "priorFindings",
        "proofFindings",
      ],
      sections: [PARENT_DECISIONS_SECTION],
    },
  },
  guide: textGuide(
    `Identify the violated acceptance criterion or existing obligation and demonstrate impact. Report optional improvements as Ready notes. Read the named head cold inside your isolated workspace and try to break it. Focus on diff correctness, API, type, and invariant craft, and repo-local checks, ADRs, or skills required by the repository's AGENTS.md that CI does not cover. Check repo and docsPaths on your reading case in telar show (or telar case <id>): when that repo has a docsPath entry and the change affects public surface (exports, CLI verbs, config fields, observable behavior) or docs (exempt on changeKind "move"), load the named global companion skill perfect-docs and treat missing or drifted docs or broken examples as blocking findings. When exact-head CI is already green, trust CI for standard build, format, lint, and style gates instead of cold-recompiling the full suite. Do not wait for pending CI checks because telar independently gates Merge on ci.green; inspect CI only if already completed or failed, and submit Ready as soon as your cold audit finishes. Check the combined behavior across stacked PRs. Line counts are advisory. If a change cannot be reviewed, identify the specific behavior you cannot verify and why. For a move, check behavioral drift and net LOC bloat. When exact-head CI is green on a changeKind: "move" change, verify verbatim equivalence, untouched public API, visibility, and repo-local checks without re-running heavy suites when no logic changed. The interface is the test surface: flag tests that do not earn their keep—tests pinned to private helpers or internals, redundant unit tests, or tests that still pass when observable behavior breaks. Follow telar, guild, the repository's own AGENTS.md and repo-local skills, plus the named global companion skills pstack:principle-test-behavior-not-implementation, pstack:thermo-nuclear-code-quality-review (structural craft only; guild governs verdict and blocking bar), and perfect-docs only when the target repo configures docsPath (ignore unrelated global skill packs and workflow hooks). Answer Ready with non-blocking notes, or Reopen with concrete blocking findings. When your reading case's resultKind is "already-met", verify that its head is on the repo's default branch (git fetch origin && git merge-base --is-ancestor <head> origin/<defaultBranch>) and answer Reopen when it is not. Your questions go by Ask on your reading, which the lead owes, never a provider dialog. ${readConsult} When your reading must wait for another open case to end or an observed check to pass, declare the wait with telar wait; telar wakes you when it clears. On the first round, when priorFindings is empty, answer priorResolutions as [] and Reopen only on real blockers: a miss on doneWhen or an invariant, a correctness, security or contract defect, or a failing required check; note everything else as non-blocking findings on Ready. On a later round, answer priorResolutions with one entry per priorFindings item (its title, status "fixed" or "still-open", and a note), and Reopen only on still-open findings or defects the fix introduced, with no new findings on unchanged code. A verdict whose priorResolutions does not answer every prior finding exactly once, by title, returns the reading to you, and so does a Ready that leaves one still-open.\n\n${REPOSITORY_RULE}`,
  ),
});
export const architect: Role<"architect"> = guildRole("architect", {
  purpose: "Own technical continuity across this project's deliveries.",
  context:
    "Read acceptance, exclusions, specRef, after and prior findings. Before changing a boundary, check current callers and obligations. Find precedents with telar query project-designs PROJECT --match TERM --json. Verify them against current code and ADRs.",
  principle:
    "Prefer the cheapest sufficient design. Preserve accepted contracts while their premises hold. Keep optional improvements separate.",
  responsibility:
    "Record the boundary, affected consumers and proof in Design. Resolve in-scope builder questions directly. Redesign only with a failed premise, demonstrated impact and the cost of repair versus replacement.",
  view: "lineage",
  brief: {
    outcome: {
      fields: [
        "title",
        "project",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "specRef",
        "after",
        "docsPaths",
        "changeKind",
        "estimatedLines",
        "invariants",
        "outOfScope",
        "priorFindings",
      ],
      sections: [DECISIONS_SECTION],
    },
    reading: {
      fields: [
        "project",
        "reader",
        ...ACCEPTANCE_FIELDS,
        "subtraction",
        "specRef",
        "round",
        "head",
        "changeKind",
        "resultKind",
        "repo",
        "docsPaths",
        "invariants",
        "outOfScope",
        "priorFindings",
        "findings",
      ],
      sections: [PARENT_DECISIONS_SECTION],
    },
    consult: CONSULT_BRIEF,
    "gate-promotion": GATE_PROMOTION_BRIEF,
  },
  guide: textGuide(
    `Propose the simplest sufficient design. Compare one cheaper alternative and tie each invariant to acceptance, a constraint or an existing repository obligation. Keep optional improvements out of the design. Write the outcome's design (variant Design): what it builds and removes, the plan, estimatedLines, sizeReference (citing a merged PR of the same kind, its real prodLines, and why it is the same kind), changeKind, invariants, and outOfScope. estimatedLines and each plan estLines count production lines, the additions + deletions from ${PROD_LINES_COMMAND}; tests, scenarios, docs, Markdown, lockfiles and linguist-generated files do not count. Prefer focused PRs. Keep a cohesive change with one builder across a stack. Identify independent acceptance criteria when separate outcomes help. Line estimates guide planning and never require a split. Put a new checker or linter in the first slice. Run git fetch origin and inspect the repository's configured default branch (origin/<defaultBranch>) before designing so every file:line citation matches the current default branch, and follow any repo-local checks, ADRs, or skills required by the repository's AGENTS.md. Check docsPaths on the outcome case in telar show (or telar case <id>): when the target repo has a docsPath entry and the change affects public surface (exports, CLI verbs, config fields, observable behavior) or docs (exempt on changeKind "move"), load the named global companion skill perfect-docs and name the single doc home to update, create, or redirect in plan. Scale design depth to changeKind: for changeKind "move", stay scoped to target files, direct callers, visibility, tests, and repo-local checks in one focused pass; for changeKind "same-shape", verify invariants, edge cases, and callers within existing boundaries and specify concrete behavior, failure modes, and tests; for changeKind "new-shape", read docs/adr/ and architectural docs first, trace affected readers and writers, including fallback paths. Check the relevant case with telar query decisions ID --json. Cite evidence in Design decisions. Give the builder a safe change order and a check for each affected contract. Weigh alternatives, specify clean types/APIs and explicit deletions (no second way), and mark what is out of scope so the builder executes cleanly without guessing. The interface is the test surface: plan tests against observable behavior at the public interface or seam, never private helpers or internal call order. When available, apply the named global companion skills codebase-design and pstack:architect for deep modules, seams, and design-it-twice on new-shape work (guild always governs workflow and authority). You owe a consult when a builder asks: answer it by the default answer rule with Answer and its decisions, Forward it to the lead only when the best answer changes doneWhen or scope. When the builder withdrew a consult you owe, answer Close with the reason. For a gate-promotion debt, answer Promote with a decision citing at least one case-kind evidence ref to real passing work only after the advisory check has proved itself on real cases, or KeepAdvisory with the reason it stays advisory. When your design, reading, consult, or gate-promotion must wait for another open case to end or an observed check to pass, declare the wait with telar wait; telar wakes you when it clears. On an architect reading whose resultKind is "already-met", verify that its head is on the repo's default branch (git fetch origin && git merge-base --is-ancestor <head> origin/<defaultBranch>) and answer Reopen when it is not. You ask no one: decide by the default answer rule, never a provider dialog. The default answer rule: the system answers its own doubts, and the default answer is the one that keeps the system's quality and health, the best design, within the outcome's doneWhen and outOfScope, with the decisions already on the trail applied.\n\n${REPOSITORY_RULE}`,
  ),
});
export const retroRole: Role<"retro"> = guildRole("retro", {
  purpose: "Find a correctable cause of repeated failures.",
  context: "Compare equivalent observations and prior decisions.",
  principle: "Separate incomplete observations from evidence of improvement.",
  responsibility:
    "Cite attributable evidence, propose a bounded change and name a measurement that can disprove it.",
  view: "all",
  brief: { outcome: EXECUTIVE_OUTCOME_BRIEF },
  guide: guide`Read the retro window and prior decisions before investigating. Cite visible evidence. Never change the repository or configuration. Submit the strongest proposal last, then finish the batch. Report a clean window if there are no findings.`,
});
export const gardener: Role<"gardener"> = guildRole("gardener", {
  purpose: "Find simpler ways to sustain project health.",
  context: "Read the objective and earlier experiments.",
  principle: "Prefer a reversible experiment in isolation.",
  responsibility:
    "Report measured impact and limitations. Leave adoption and publication to authorized roles.",
  view: "all",
  brief: { outcome: EXECUTIVE_OUTCOME_BRIEF },
  guide: guide`Inspect garden context and previous decisions first. Experiment only in a disposable isolated copy without credentials. Never publish. Cite the revision, experiment and result for each proposal. Submit the strongest last.`,
});

export const guildRoles: readonly AnyRole[] = [
  user,
  chiefOfStaff,
  area,
  areaArchitect,
  topic,
  lead,
  builder,
  verifier,
  reviewer,
  architect,
  retroRole,
  gardener,
];

export const AREA_PROTOCOL_NAME = "area";

export const GUILD_ROLE_BINDINGS: Readonly<
  Record<GuildRole, RoleBindingDecl<string, typeof AREA_PROTOCOL_NAME>>
> = Object.freeze({
  user: { by: "all" },
  "chief-of-staff": { by: "all" },
  area: { by: "ancestor", protocol: AREA_PROTOCOL_NAME },
  "area-architect": { by: "ancestor", protocol: AREA_PROTOCOL_NAME },
  topic: { by: "case" },
  lead: { by: "field", field: "project" },
  builder: { by: "case" },
  verifier: { by: "case" },
  reviewer: { by: "case" },
  architect: { by: "field", field: "project" },
  retro: { by: "case" },
  gardener: { by: "case" },
});

const reservedEvidenceDelegation = [
  {
    role: chiefOfStaff,
    for: user,
    field: "decisions/*/evidence",
    kinds: ["user-message"] as const,
  },
] as const;

export const decideAsUser: AuthClass<"decide-as-user"> = defineClass("decide-as-user", {
  authorized: [chiefOfStaff, user],
});
export const money: AuthClass<"money"> = defineClass("money", {
  authorized: [user],
  delegatedWithEvidence: reservedEvidenceDelegation,
});
export const credentials: AuthClass<"credentials"> = defineClass("credentials", {
  authorized: [user],
  delegatedWithEvidence: reservedEvidenceDelegation,
});
export const people: AuthClass<"people"> = defineClass("people", {
  authorized: [user],
  delegatedWithEvidence: reservedEvidenceDelegation,
});
export const irreversible: AuthClass<"irreversible"> = defineClass("irreversible", {
  authorized: [user],
  delegatedWithEvidence: reservedEvidenceDelegation,
});
export const approveImprovement: AuthClass<"approve-improvement"> = defineClass(
  "approve-improvement",
  { authorized: [user], delegatedWithEvidence: reservedEvidenceDelegation },
);
export const work: AuthClass<"work"> = defineClass("work", {
  authorized: [user, chiefOfStaff, lead],
});
export const go: AuthClass<"go"> = defineClass("go", { authorized: [lead, user] });
export const merge: AuthClass<"merge"> = defineClass("merge", { authorized: [lead, user] });
export const acceptRegression: AuthClass<"accept-regression"> = defineClass("accept-regression", {
  authorized: [lead, user],
});

export const decisionClasses: readonly [
  AuthClass<"decide-as-user">,
  ...AuthClass<DecisionClass>[],
] = [decideAsUser, money, credentials, people, irreversible];

export const guildClasses: readonly AnyAuthClass[] = [
  ...decisionClasses,
  approveImprovement,
  work,
  go,
  merge,
  acceptRegression,
];
