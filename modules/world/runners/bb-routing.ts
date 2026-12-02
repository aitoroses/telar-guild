import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { RunnerError, type RunnerSeatRef, type WorldPowers } from "telar/spec";
import { gitWorkspace, type GitRepo, type GitWorkspaceRoots } from "telar/std";
import type { BbOptions } from "./bb-options.ts";

const ProjectRepoRuleSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  remote: Schema.NonEmptyString,
  defaultBranch: Schema.NonEmptyString,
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
  name: "config" | "home" | "repos" | "workspaces",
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

export function projectGitRepos(
  project: string,
  powers: WorldPowers,
): Result.Result<readonly GitRepo[], string> {
  const decoded = decodeGuildRules(powers.read.rules());
  if (Result.isFailure(decoded)) {
    return Result.fail(`adopted rules are invalid: ${String(decoded.failure)}`);
  }
  const entry = decoded.success.projects?.[project];
  if (entry === undefined || entry.repos.length === 0) {
    return Result.fail(`project ${JSON.stringify(project)} has no repos in adopted rules`);
  }
  return Result.succeed(
    entry.repos.map((repo) => ({
      id: repo.id,
      url: repo.remote,
      base: repo.defaultBranch,
    })),
  );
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

export function prepareSeatEnvironment(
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
  const workspace = gitWorkspace(powers, workspaceRoots(powers)).prepare({
    seat: seat.seat,
    branch: `seat/${seat.installation}/${seat.seat}`,
    repos: repos.success,
  });
  return {
    dir:
      workspace.repos.length === 1 && workspace.repos[0] !== undefined
        ? workspace.repos[0].dir
        : workspace.dir,
    hasWorktree: true,
  };
}
