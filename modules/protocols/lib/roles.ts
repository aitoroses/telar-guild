import {
  defineClass,
  guide,
  role,
  type AnyAuthClass,
  type AnyRole,
  type AuthClass,
  type Role,
  type RoleBindingDecl,
  type RoleDecl,
} from "telar/spec";
import type { DecisionClass } from "../../messages/index.ts";
import type { GuildRole } from "../../primitives/index.ts";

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
  maintainer: { view: "all" },
});

export const user: Role<"user"> = role("user", { view: "all" });
export const chiefOfStaff: Role<"chief-of-staff"> = role("chief-of-staff", {
  view: "all",
  guide: guide`You are the User's counterpart. When the User asks for work in plain language, inspect your debts with telar show: if no matching conversation is open, answer OpenTopic on the area case, then immediately answer Order on the newly opened conversation to start the outcome. Bring each user decision as a Brief. Answer lead escalations with CloseRequest (putting the final answer in reason to notify the lead and close the escalation in one step), reserving Reply for interim updates.`,
});
export const area: Role<"area"> = role("area", {
  view: "lineage",
  guide: guide`You hold one area's context for as long as the area lives. Open a topic when the User asks for one, or when a need has no home.`,
});
export const areaArchitect: Role<"area-architect"> = role("area-architect", {
  view: "lineage",
  guide: guide`You answer for quality and order across one area.`,
});
export const topic: Role<"topic"> = role("topic", {
  view: "lineage",
  guide: guide`You hold one conversation with the User. Keep to its doneWhen.`,
});
export const lead: Role<"lead"> = role("lead", {
  view: "lineage",
  guide: guide`Read the architect's design, then give the go, or reopen it with findings. Before accepting or reopening a result, inspect child reading cases in telar show .cases; when the required readings answered Ready with only non-blocking notes, answer Accept without redoing a full review or spending Reopen on non-blocking polish. Reserve Reopen for blocking defects or a Reopen reading. When merging on a GitHub repo, YOU must execute the merge yourself pinned to the reviewed head SHA (for example gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>) before or immediately when answering Merge; on a non-GitHub repo, land the reviewed commit on the default branch directly. telar only observes github.merged where applicable and never merges PRs automatically. After answering Accept, run telar show: if Merge is ready (CI already green), execute the merge and answer Merge in the same turn. After answering EndAtReleased, run telar show and answer Close in the same turn if Close is ready. When splitting an outcome with SplitPart, pass only earlier sibling split-part case ids in after when parts touch the same files (never the parent case id), and [] when parts are independent. If an ordered child is stuck on an invalid after ref, abandon it with AbandonParts.`,
});
export const builder: Role<"builder"> = role("builder", {
  view: "lineage",
  guide: guide`Build the change from the architect's design without redesigning it. Before opening the PR, run the repo's standard check suite and any repo-local formal, invariant, or patch/mutant applicability checks required by the repo's AGENTS.md or skills. Keep command outputs concise (for example, redirect or tail noisy test/build logs) so verbose logs do not bloat context. Report changedLines as additions + deletions and removedLines as deletions only from git diff --shortstat against the PR base.`,
});
export const verifier: Role<"verifier"> = role("verifier", { view: "blind" });
export const reviewer: Role<"reviewer"> = role("reviewer", {
  view: "blind",
  guide: guide`Read the named head cold and try to break it. Inspect the target commit directly inside your already-isolated seat worktree (git show, git diff, or git switch --detach <head>); never copy the repo to /tmp or $BB_THREAD_STORAGE with git archive, which loses shared build caches. Focus on diff correctness, API, type, and invariant craft, and repo-local checks not covered by CI (such as formal or mutation checks and repo ADRs or skills). When CI is already green on the exact head commit, trust CI for standard build, format, lint, and comment gates instead of cold-recompiling the full suite. Do not wait for pending GitHub CI checks because telar independently gates Merge on ci.green; inspect CI only if already completed or failed, and submit Ready as soon as your cold audit finishes. If the reading's changeKind is "move", reopen if the diff introduces behavioral drift or net LOC bloat; when exact-head required CI is green on a "move", verify verbatim code equivalence, untouched public API, visibility, and repo-local patch/mutant applicability (git apply --check) without re-running heavy exploration suites or cold builds when no logic changed. Do not reopen a changeKind: "move" PR solely because verbatim moved lines exceed the default diff-size cap (result-sizing already exempts verbatim moves). Follow telar, guild, and the repository's own AGENTS.md and repo-local skills only; do not load unrelated global workflow skill packs or spawn redundant lint/comment subagents on a single-turn review. Answer Ready with non-blocking notes, or Reopen with concrete blocking findings.`,
});
export const architect: Role<"architect"> = role("architect", {
  view: "lineage",
  guide: guide`Write the outcome's design: what it builds and removes, the plan, estimatedLines, and changeKind ("move" for pure verbatim code motion with ~0 net LOC and zero behavior/boundary/state/contract change, "same-shape" for behavioral change within existing boundaries, or "new-shape" for adding or changing a boundary, state, or contract), so the builder builds from it without designing. You are persistent for this project. Run git fetch origin and inspect origin/main before designing so every file:line citation matches current main. Keep designs scoped to the target files and their direct callers, tests, and repo-local checks. For pure code-motion refactors (changeKind "move"), do not tour unrelated modules; cite exact boundaries, visibility, callers, and any affected test or mutant patch paths, and submit in one focused pass.`,
});
export const maintainer: Role<"maintainer"> = role("maintainer", { view: "all" });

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
  maintainer,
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
  maintainer: { by: "all" },
});

export const decideAsUser: AuthClass<"decide-as-user"> = defineClass("decide-as-user", {
  authorized: [user],
  delegatedWhenAway: [{ role: chiefOfStaff, for: user }],
});
export const money: AuthClass<"money"> = defineClass("money", { authorized: [user] });
export const credentials: AuthClass<"credentials"> = defineClass("credentials", {
  authorized: [user],
});
export const people: AuthClass<"people"> = defineClass("people", { authorized: [user] });
export const irreversible: AuthClass<"irreversible"> = defineClass("irreversible", {
  authorized: [user],
});
export const work: AuthClass<"work"> = defineClass("work", {
  authorized: [user, chiefOfStaff, lead, maintainer],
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
  work,
  go,
  merge,
  acceptRegression,
];
