import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  RunnerError,
  type ProcessGrantDecl,
  type RunnerSeatRef,
  type WorldPowers,
} from "telar/spec";
import { gitWorkspace, type GitRepo, type GitWorkspaceRoots } from "telar/std";
import type { BbOptions } from "./bb-options.ts";

const WorkspaceCacheFileRuleSchema = Schema.Struct({
  path: Schema.NonEmptyString,
  content: Schema.String,
});

const ProjectRepoRuleSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  remote: Schema.NonEmptyString,
  defaultBranch: Schema.NonEmptyString,
  docsPath: Schema.optionalKey(Schema.NonEmptyString),
  workspaceCacheFiles: Schema.optionalKey(Schema.Array(WorkspaceCacheFileRuleSchema)),
});

const GuildRulesSchema = Schema.Struct({
  areas: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  projects: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        area: Schema.optionalKey(Schema.NonEmptyString),
        repos: Schema.Array(ProjectRepoRuleSchema),
      }),
    ),
  ),
});

type GuildRules = Schema.Schema.Type<typeof GuildRulesSchema>;

const decodeGuildRules = Schema.decodeUnknownResult(GuildRulesSchema);

function readGuildRules(read: WorldPowers["read"]): GuildRules {
  const decoded = decodeGuildRules(read.rules());
  return Result.isSuccess(decoded) ? decoded.success : {};
}

function multiAreaProjectArea(seat: RunnerSeatRef, rules: GuildRules): string | undefined {
  if ((rules.areas?.length ?? 0) <= 1) return undefined;
  if (seat.binding.kind !== "field" || seat.binding.field !== "project") return undefined;
  return rules.projects?.[seat.binding.value]?.area;
}

export function resolveParentThread(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: Pick<WorldPowers, "read">,
): string | undefined {
  if (options.parentThread !== undefined) return options.parentThread;
  const seatThread = (role: string, eligibleFor?: string): string | undefined => {
    const seats = powers.read.seats({
      role,
      ...(eligibleFor !== undefined ? { eligibleFor } : {}),
    });
    for (const s of seats) {
      if (s.id === seat.seat) continue;
      const thread = s.holder?.["thread"];
      if (typeof thread === "string" && thread.length > 0) return thread;
    }
    return undefined;
  };
  const areaSeatThread = (areaId: string | undefined): string | undefined => {
    if (areaId === undefined) return undefined;
    for (const s of powers.read.seats({ role: "area" })) {
      if (s.id === seat.seat || s.binding.kind !== "ancestor") continue;
      if (powers.read.case(s.binding.case)?.data["area"] !== areaId) continue;
      const thread = s.holder?.["thread"];
      if (typeof thread === "string" && thread.length > 0) return thread;
    }
    return undefined;
  };
  const rules = readGuildRules(powers.read);
  const multiArea = (rules.areas?.length ?? 0) > 1;
  const caseId =
    seat.binding.kind === "case" || seat.binding.kind === "ancestor"
      ? seat.binding.case_id
      : undefined;
  switch (seat.role) {
    case "chief-of-staff":
    case "maintainer":
    case "user":
      return undefined;
    case "area":
    case "area-architect":
      return multiArea ? undefined : seatThread("chief-of-staff");
    case "lead":
    case "architect": {
      const projectArea = multiAreaProjectArea(seat, rules);
      if (projectArea !== undefined) return areaSeatThread(projectArea);
      return seatThread("chief-of-staff");
    }
    case "topic":
      return seatThread("area", caseId) ?? seatThread("chief-of-staff");
    case "builder":
    case "verifier":
    case "reviewer":
      return seatThread("lead", caseId) ?? seatThread("chief-of-staff");
    default:
      return undefined;
  }
}

export function resolveSectionName(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: Pick<WorldPowers, "read">,
): string | undefined {
  if (options.section !== undefined) return options.section;
  if (seat.role === "area" || seat.role === "area-architect") {
    if (seat.binding.kind !== "ancestor") return undefined;
    const value = powers.read.case(seat.binding.case_id)?.data["area"];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
  const rules = readGuildRules(powers.read);
  if (seat.role === "lead" || seat.role === "architect") {
    return multiAreaProjectArea(seat, rules);
  }
  if (seat.role === "chief-of-staff" || seat.role === "maintainer") {
    const areas = rules.areas;
    return areas !== undefined && areas.length === 1 && areas[0] !== undefined
      ? areas[0]
      : seat.installation;
  }
  return undefined;
}

export function requireRoot(
  powers: WorldPowers,
  name: "config" | "home" | "repos" | "workspaces" | "cache",
): string {
  const dir = powers.roots[name];
  if (typeof dir !== "string" || dir.length === 0) {
    throw new RunnerError(
      "RUNNER_ERROR",
      name === "config"
        ? 'missing root "config" on WorldPowers'
        : `missing granted root ${JSON.stringify(name)}; grant roots: [{ root: ${JSON.stringify(name)} }] to guild`,
    );
  }
  return dir;
}

export function workspaceRoots(powers: WorldPowers): GitWorkspaceRoots {
  return {
    repos: requireRoot(powers, "repos"),
    workspaces: requireRoot(powers, "workspaces"),
  };
}

export function seatProject(
  seat: RunnerSeatRef,
  powers: Pick<WorldPowers, "read">,
): string | undefined {
  const { binding } = seat;
  if (binding.kind === "field") {
    return binding.field === "project" && binding.value.length > 0 ? binding.value : undefined;
  }
  if (binding.kind === "case") {
    const value = powers.read.case(binding.case_id)?.data["project"];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
  return undefined;
}

type ProjectRepoRule = Schema.Schema.Type<typeof ProjectRepoRuleSchema>;

function projectRepoRules(
  project: string,
  powers: WorldPowers,
): Result.Result<readonly ProjectRepoRule[], string> {
  const decoded = decodeGuildRules(powers.read.rules());
  if (Result.isFailure(decoded)) {
    return Result.fail(`adopted rules are invalid: ${String(decoded.failure)}`);
  }
  const entry = decoded.success.projects?.[project];
  if (entry === undefined || entry.repos.length === 0) {
    return Result.fail(`project ${JSON.stringify(project)} has no repos in adopted rules`);
  }
  return Result.succeed(entry.repos);
}

export function projectGitRepos(
  project: string,
  powers: WorldPowers,
): Result.Result<readonly GitRepo[], string> {
  const repos = projectRepoRules(project, powers);
  if (Result.isFailure(repos)) return Result.fail(repos.failure);
  return Result.succeed(
    repos.success.map((repo) => ({
      id: repo.id,
      url: repo.remote,
      base: repo.defaultBranch,
    })),
  );
}

function escapeQuotedPath(value: string): string {
  return JSON.stringify(value).slice(1, -1).replaceAll("\u007f", "\\u007f");
}

function hasUnquotedUnsafeControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x00 || code === 0x0a || code === 0x0d) return true;
  }
  return false;
}

function renderWorkspaceCacheContent(path: string, content: string, cacheDir: string): string {
  if (!content.includes("{{cache}}")) return content;
  if (path.endsWith(".toml") || path.endsWith(".json")) {
    const escaped = escapeQuotedPath(cacheDir);
    return content.replaceAll("{{cache}}", () => escaped);
  }
  if (hasUnquotedUnsafeControlChar(cacheDir)) {
    throw new RunnerError(
      "RUNNER_ERROR",
      `cache root path for workspaceCacheFiles "${path}" contains unsafe control characters (CR, LF, or NUL)`,
    );
  }
  return content.replaceAll("{{cache}}", () => cacheDir);
}

function materializeWorkspaceCacheFiles(
  repos: readonly ProjectRepoRule[],
  powers: WorldPowers,
): void {
  let cacheRoot: string | undefined;
  for (const repo of repos) {
    const files = repo.workspaceCacheFiles;
    if (files === undefined || files.length === 0) continue;
    for (const entry of files) {
      let rendered = entry.content;
      if (rendered.includes("{{cache}}")) {
        cacheRoot ??= requireRoot(powers, "cache");
        rendered = renderWorkspaceCacheContent(
          entry.path,
          entry.content,
          `${cacheRoot}/${repo.id}`,
        );
      }
      if (powers.files.read("workspaces", entry.path) !== rendered) {
        powers.files.write("workspaces", entry.path, rendered);
      }
    }
  }
}

export const BB_WORKTREE_PREFACE =
  "Work directly in this seat worktree; do not copy the repo elsewhere.";

export function existingSeatEnvironment(
  seat: RunnerSeatRef,
  powers: WorldPowers,
): { readonly dir: string; readonly hasWorktree: boolean } {
  const project = seatProject(seat, powers);
  if (project === undefined) {
    return { dir: requireRoot(powers, "home"), hasWorktree: false };
  }
  const repos = projectGitRepos(project, powers);
  if (Result.isFailure(repos)) {
    throw new RunnerError("RUNNER_ERROR", repos.failure);
  }
  const seatDir = `${requireRoot(powers, "workspaces")}/${seat.seat}`;
  return {
    dir:
      repos.success.length === 1 && repos.success[0] !== undefined
        ? `${seatDir}/${repos.success[0].id}`
        : seatDir,
    hasWorktree: true,
  };
}

/**
 * The repos that still need this seat's worktree. A repo whose worktree is on the seat branch or
 * detached is kept as is. Throws `WORKSPACE_FOREIGN_BRANCH` when one sits on another branch.
 */
function reposWithoutSeatWorktree(
  seat: RunnerSeatRef,
  repos: readonly ProjectRepoRule[],
  powers: WorldPowers,
): readonly ProjectRepoRule[] {
  const reposRoot = requireRoot(powers, "repos");
  const seatBranch = `refs/heads/seat/${seat.installation}/${seat.seat}`;
  return repos.filter((repo) => {
    let porcelain: string | undefined;
    try {
      const out = powers.process({
        executable: "git",
        args: ["worktree", "list", "--porcelain"],
        cwd: `${reposRoot}/${repo.id}.git`,
      });
      porcelain = out.exitCode === 0 ? out.stdout : undefined;
    } catch {
      porcelain = undefined;
    }
    const suffix = `/${seat.seat}/${repo.id}`;
    const entry = (porcelain ?? "")
      .split("\n\n")
      .map((block) => block.split("\n"))
      .find(
        (lines) =>
          lines.some((l) => l.startsWith("worktree ") && l.endsWith(suffix)) &&
          !lines.some((l) => l.startsWith("prunable")),
      );
    if (entry === undefined) return true;
    const branch = entry.find((l) => l.startsWith("branch "))?.slice("branch ".length);
    if (branch !== undefined && branch !== seatBranch) {
      const path = entry.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
      throw new RunnerError(
        "WORKSPACE_FOREIGN_BRANCH",
        `seat worktree ${String(path)} is on ${branch}, not ${seatBranch}`,
      );
    }
    return false;
  });
}

/** The one process grant the orphan rename needs: `mv` that never overwrites its target. */
export const ORPHAN_RENAME_GRANT: ProcessGrantDecl = Object.freeze({
  executable: "mv",
  argsPrefix: Object.freeze(["-n", "--"]),
});

/**
 * Renames each repo dir under the seat whose `.git` file no longer resolves (its worktree admin
 * entry was pruned) to `<dir>.orphan-<UTC>`, so `gitWorkspace.prepare` can add a fresh worktree.
 * A valid worktree and an absent dir are left alone, and nothing is deleted.
 */
function renameOrphanedSeatDirs(
  seat: RunnerSeatRef,
  repos: readonly ProjectRepoRule[],
  powers: WorldPowers,
): void {
  const cwd = requireRoot(powers, "workspaces");
  for (const repo of repos) {
    const dir = `${seat.seat}/${repo.id}`;
    const git = (...args: string[]) => powers.process({ executable: "git", args, cwd });
    const resolved = git("rev-parse", "--resolve-git-dir", `${dir}/.git`);
    if (resolved.exitCode === 0 || git("hash-object", "--", `${dir}/.git`).exitCode !== 0) continue;
    const utc = resolved.startedAt.replace(/\.\d+/, "").replaceAll(/[-:]/g, "");
    const mv = powers.process({
      executable: "mv",
      args: ["-n", "--", dir, `${dir}.orphan-${utc}`],
      cwd,
    });
    if (mv.exitCode !== 0) {
      throw new RunnerError(
        "RUNNER_ERROR",
        `cannot rename orphaned seat directory ${dir}: ${mv.stderr.trim()}`,
      );
    }
  }
}

export function prepareSeatEnvironment(
  seat: RunnerSeatRef,
  powers: WorldPowers,
): { readonly dir: string; readonly hasWorktree: boolean } {
  const project = seatProject(seat, powers);
  if (project === undefined) {
    return { dir: requireRoot(powers, "home"), hasWorktree: false };
  }
  const repoRules = projectRepoRules(project, powers);
  if (Result.isFailure(repoRules)) {
    throw new RunnerError("RUNNER_ERROR", repoRules.failure);
  }
  materializeWorkspaceCacheFiles(repoRules.success, powers);
  const missing = reposWithoutSeatWorktree(seat, repoRules.success, powers);
  if (missing.length > 0) {
    renameOrphanedSeatDirs(seat, missing, powers);
    gitWorkspace(powers, workspaceRoots(powers)).prepare({
      seat: seat.seat,
      branch: `seat/${seat.installation}/${seat.seat}`,
      repos: missing.map((repo) => ({ id: repo.id, url: repo.remote, base: repo.defaultBranch })),
    });
  }
  return existingSeatEnvironment(seat, powers);
}
