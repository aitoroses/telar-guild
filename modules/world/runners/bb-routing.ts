import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { RunnerError, type RunnerSeatRef, type WorldPowers } from "telar/spec";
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

/** Every repo id the adopted rules name, across projects. */
export function ruleRepoIds(powers: WorldPowers): readonly string[] {
  const projects = Object.values(readGuildRules(powers.read).projects ?? {});
  return [...new Set(projects.flatMap((p) => p.repos.map((r) => r.id)))];
}

/**
 * `reuse` when every repo already has this seat's worktree on the seat branch or detached,
 * `prepare` otherwise. Throws `WORKSPACE_FOREIGN_BRANCH` when one sits on another branch.
 */
function seatWorktreeState(
  seat: RunnerSeatRef,
  repos: readonly ProjectRepoRule[],
  powers: WorldPowers,
): "reuse" | "prepare" {
  const reposRoot = requireRoot(powers, "repos");
  const seatBranch = `refs/heads/seat/${seat.installation}/${seat.seat}`;
  let reuse = true;
  for (const repo of repos) {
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
    const branch = entry?.find((l) => l.startsWith("branch "))?.slice("branch ".length);
    if (entry === undefined) {
      reuse = false;
    } else if (branch !== undefined && branch !== seatBranch) {
      const path = entry.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
      throw new RunnerError(
        "WORKSPACE_FOREIGN_BRANCH",
        `seat worktree ${String(path)} is on ${branch}, not ${seatBranch}`,
      );
    }
  }
  return reuse ? "reuse" : "prepare";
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
  if (seatWorktreeState(seat, repoRules.success, powers) === "reuse") {
    return existingSeatEnvironment(seat, powers);
  }
  const workspace = gitWorkspace(powers, workspaceRoots(powers)).prepare({
    seat: seat.seat,
    branch: `seat/${seat.installation}/${seat.seat}`,
    repos: repoRules.success.map((repo) => ({
      id: repo.id,
      url: repo.remote,
      base: repo.defaultBranch,
    })),
  });
  return {
    dir:
      workspace.repos.length === 1 && workspace.repos[0] !== undefined
        ? workspace.repos[0].dir
        : workspace.dir,
    hasWorktree: true,
  };
}
