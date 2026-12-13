import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  RunnerError,
  type ProcessGrantDecl,
  type RunnerSeatRef,
  type WorldPowers,
  type WorldProcessResult,
} from "telar/spec";
import { gitWorkspace, type GitRepo, type GitWorkspaceRoots } from "telar/std";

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

export interface GuildRules {
  readonly areas?: readonly string[];
  readonly projects?: Readonly<
    Record<
      string,
      {
        readonly area?: string;
        readonly repos: readonly {
          readonly id: string;
          readonly remote: string;
          readonly defaultBranch: string;
          readonly docsPath?: string;
          readonly workspaceCacheFiles?: readonly {
            readonly path: string;
            readonly content: string;
          }[];
        }[];
      }
    >
  >;
}

const decodeGuildRules = Schema.decodeUnknownResult(GuildRulesSchema);

export function readGuildRules(read: WorldPowers["read"]): GuildRules {
  const decoded = decodeGuildRules(read.rules());
  return Result.isSuccess(decoded) ? decoded.success : {};
}

export function requireRoot(
  powers: Pick<WorldPowers, "roots">,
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
  powers: Pick<WorldPowers, "read">,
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
  powers: Pick<WorldPowers, "read">,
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

export const WORKTREE_PREFACE =
  "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.";

/** `git ls-remote`, which `prepareSeatEnvironment` runs to find a predecessor's pushed branch. */
export const SEAT_BASE_GRANT: ProcessGrantDecl = Object.freeze({
  executable: "git",
  argsPrefix: Object.freeze(["ls-remote"] as const),
});

/** A seat's directory, whether it holds worktrees, and the preface its first prompt starts with. */
interface SeatEnvironment {
  readonly dir: string;
  readonly hasWorktree: boolean;
  readonly preface: string;
}

export function existingSeatEnvironment(
  seat: RunnerSeatRef,
  powers: Pick<WorldPowers, "read" | "roots">,
): SeatEnvironment {
  const project = seatProject(seat, powers);
  if (project === undefined) {
    return { dir: requireRoot(powers, "home"), hasWorktree: false, preface: "" };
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
    preface: WORKTREE_PREFACE,
  };
}

/** The git calls `returnSeatBranch` adds to the runner's grants: the ancestry check and the HEAD rename. */
export const SEAT_RETURN_GRANTS: readonly ProcessGrantDecl[] = Object.freeze([
  Object.freeze({
    executable: "git",
    argsPrefix: Object.freeze(["merge-base", "--is-ancestor"] as const),
  }),
  Object.freeze({
    executable: "git",
    argsPrefix: Object.freeze(["symbolic-ref", "HEAD"] as const),
  }),
]);

/** A seat worktree the wake moved from the branch the agent switched to back to its seat branch. */
interface ReturnedRepo {
  readonly repo: string;
  readonly from: string;
  readonly to: string;
}

const shortBranch = (ref: string): string => ref.replace(/^refs\/heads\//, "");

/**
 * Returns a seat worktree on another branch to its seat branch when that is safe: the seat branch
 * exists, is checked out nowhere else and is an ancestor of the branch checked out. The seat branch
 * is fast-forwarded with a compare-and-swap `update-ref` and HEAD is renamed with `symbolic-ref`,
 * so the commit, the index and every working file stay as they were. Nothing is pushed, fetched or
 * deleted. Any other case throws `WORKSPACE_FOREIGN_BRANCH` naming both branches and the repair,
 * and changes nothing.
 */
function returnSeatBranch(
  repo: string,
  path: string,
  branch: string,
  seatBranch: string,
  otherBlocks: readonly (readonly string[])[],
  powers: WorldPowers,
): ReturnedRepo {
  const cwd = `${requireRoot(powers, "repos")}/${repo}.git`;
  const run = (args: readonly string[], at = cwd): WorldProcessResult => {
    try {
      return powers.process({ executable: "git", args: [...args], cwd: at });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw new RunnerError(
        "RUNNER_ERROR",
        `git ${args[0]} returning ${path} to ${seatBranch} failed: ${why}; the next wake retries`,
      );
    }
  };
  const failed = (args: readonly string[], out: WorldProcessResult): RunnerError =>
    new RunnerError(
      "RUNNER_ERROR",
      `git ${args.join(" ")} returning ${path} to ${seatBranch} failed: ${out.stderr.trim() || `exit ${String(out.exitCode)}`}; the next wake retries`,
    );
  const seat = shortBranch(seatBranch);
  const other = shortBranch(branch);
  const refuse = (reason: string, repair: string): RunnerError =>
    new RunnerError(
      "WORKSPACE_FOREIGN_BRANCH",
      `seat worktree ${path} is on ${branch}, and ${seat} ${reason}; nothing was changed. Repair ${repair}`,
    );
  const sha = (ref: string): string | undefined => {
    const args = ["rev-parse", "--verify", "--quiet", ref];
    const out = run(args);
    if (out.exitCode === 1) return undefined;
    if (out.exitCode !== 0) throw failed(args, out);
    return out.stdout.trim();
  };

  const seatSha = sha(seatBranch);
  if (seatSha === undefined) {
    throw refuse(
      "is missing",
      `in ${path}: if ${seat} was pushed, git fetch origin ${seat}:${seat}; otherwise git branch ${seat} ${other}. The next wake returns the worktree, or, if ${seat} is not an ancestor of ${other}, refuses with the diverged repair.`,
    );
  }
  const elsewhere = otherBlocks.find((lines) => lines.includes(`branch ${seatBranch}`));
  if (elsewhere !== undefined) {
    const holder = elsewhere.find((l) => l.startsWith("worktree "))?.slice("worktree ".length);
    throw refuse(
      `is checked out in ${String(holder)}`,
      `in ${String(holder)}: commit, then git switch --detach. The next wake returns the worktree.`,
    );
  }
  const branchSha = sha(branch);
  if (branchSha === undefined) {
    throw new RunnerError(
      "RUNNER_ERROR",
      `${branch} checked out in ${path} did not resolve; the next wake retries`,
    );
  }
  const ancestry = ["merge-base", "--is-ancestor", seatSha, branchSha];
  const ancestor = run(ancestry);
  if (ancestor.exitCode === 1) {
    throw refuse(
      "is not an ancestor of it",
      `in ${path}: commit or stash, git switch ${seat}, bring the seat's commits over from ${other} with git merge or git cherry-pick, then push ${seat}.`,
    );
  }
  if (ancestor.exitCode !== 0) throw failed(ancestry, ancestor);
  // update-ref runs before symbolic-ref: when symbolic-ref then fails, the next wake finds the seat
  // branch at the checked-out commit, the ancestry check passes, and the return converges.
  const fastForward = ["update-ref", seatBranch, branchSha, seatSha];
  const moved = run(fastForward);
  if (moved.exitCode !== 0) throw failed(fastForward, moved);
  const rename = ["symbolic-ref", "HEAD", seatBranch];
  const renamed = run(rename, path);
  if (renamed.exitCode !== 0) throw failed(rename, renamed);
  return { repo, from: shortBranch(branch), to: shortBranch(seatBranch) };
}

function returnedPreface(returned: readonly ReturnedRepo[]): string {
  return returned
    .map(
      ({ repo, from, to }) =>
        `The wake returned repo ${repo} from branch ${from} to this seat's branch ${to} at the same commit, with uncommitted changes kept; ${from} is left as it was. Commit only on ${to}, or its ${to}-<part> branches for a stacked split; never check out or create any other branch in this worktree.`,
    )
    .join(" ");
}

/**
 * The repos that still need this seat's worktree, and the worktrees the wake returned to the seat
 * branch. A repo whose worktree is on the seat branch, on one of its `<seat branch>-<part>` stack
 * branches or detached is kept as is; one on another branch goes through `returnSeatBranch`.
 */
function reposWithoutSeatWorktree(
  seat: RunnerSeatRef,
  repos: readonly ProjectRepoRule[],
  powers: WorldPowers,
): { readonly missing: readonly ProjectRepoRule[]; readonly returned: readonly ReturnedRepo[] } {
  const reposRoot = requireRoot(powers, "repos");
  const seatBranch = `refs/heads/seat/${seat.installation}/${seat.seat}`;
  const returned: ReturnedRepo[] = [];
  const missing = repos.filter((repo) => {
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
    const blocks = (porcelain ?? "").split("\n\n").map((block) => block.split("\n"));
    const entry = blocks.find(
      (lines) =>
        lines.some((l) => l.startsWith("worktree ") && l.endsWith(suffix)) &&
        !lines.some((l) => l.startsWith("prunable")),
    );
    if (entry === undefined) return true;
    const branch = entry.find((l) => l.startsWith("branch "))?.slice("branch ".length);
    // seat/<installation>/<seat>-<part> branches are the seat's stack; the hyphen keeps s-000007
    // from claiming s-0000070.
    if (branch !== undefined && branch !== seatBranch && !branch.startsWith(`${seatBranch}-`)) {
      const path = entry.find((l) => l.startsWith("worktree "))?.slice("worktree ".length) ?? "";
      const others = blocks.filter((lines) => lines !== entry);
      returned.push(returnSeatBranch(repo.id, path, branch, seatBranch, others, powers));
    }
    return false;
  });
  return { missing, returned };
}

/** Removes the seat's worktrees, seat directory and seat branch when its project is in the adopted rules. */
export function removeSeatEnvironment(seat: RunnerSeatRef, powers: WorldPowers): void {
  const project = seatProject(seat, powers);
  const repos = project !== undefined ? projectGitRepos(project, powers) : undefined;
  if (repos === undefined || Result.isFailure(repos)) return;
  gitWorkspace(powers, workspaceRoots(powers)).remove({
    seat: seat.seat,
    repos: repos.success.map((repo) => repo.id),
  });
}

/**
 * The branches of this seat's closed predecessors, newest first: seats with its role and its case
 * binding. A project-bound, ancestor-bound or home seat has none.
 */
function predecessorBranches(seat: RunnerSeatRef, powers: WorldPowers): readonly string[] {
  const { binding } = seat;
  if (binding.kind !== "case") return [];
  return powers.read
    .seats({ role: seat.role })
    .filter(
      (s) =>
        s.id !== seat.seat &&
        s.phase === "closed" &&
        s.binding.kind === "case" &&
        s.binding.case === binding.case_id,
    )
    .map((s) => s.id)
    .toSorted((a, b) => b.localeCompare(a, "en", { numeric: true }))
    .map((id) => `seat/${seat.installation}/${id}`);
}

/**
 * Whether `branch` is on the repo's remote. A failed lookup throws, so the wake fails before any
 * worktree exists and the next wake looks again, instead of settling on an older base.
 */
function remoteHasBranch(repo: ProjectRepoRule, branch: string, powers: WorldPowers): boolean {
  const failed = (why: string): RunnerError =>
    new RunnerError(
      "RUNNER_ERROR",
      `git ls-remote for ${branch} on repo ${repo.id} failed: ${why}; the next wake retries`,
    );
  let out: WorldProcessResult;
  try {
    out = powers.process({
      executable: "git",
      args: ["ls-remote", "--heads", "--", repo.remote, `refs/heads/${branch}`],
      cwd: requireRoot(powers, "repos"),
    });
  } catch (error) {
    throw failed(error instanceof Error ? error.message : String(error));
  }
  if (out.exitCode !== 0) throw failed(out.stderr.trim() || `exit ${String(out.exitCode)}`);
  return out.stdout.trim().length > 0;
}

/** The newest predecessor branch on the repo's remote, or undefined when none was pushed. */
function predecessorBase(
  predecessors: readonly string[],
  repo: ProjectRepoRule,
  powers: WorldPowers,
): string | undefined {
  return predecessors.find((branch) => remoteHasBranch(repo, branch, powers));
}

function continuedPreface(
  continued: readonly { readonly repo: string; readonly base: string }[],
): string {
  const starts = continued.map(({ repo, base }) => `repo ${repo} starts from ${base}`).join("; ");
  return `This seat continues its predecessor's pushed work: ${starts}. Push your own branch, open the pull request from it, and close any open pull request from the predecessor branch with a comment linking the new one. Never check out another seat's branch.`;
}

/**
 * Prepares the worktrees a seat still lacks on its own branch `seat/<installation>/<seat>`. A
 * case-bound seat whose closed predecessor pushed its branch starts from that branch, not from
 * the default branch, and its preface names it.
 */
export function prepareSeatEnvironment(seat: RunnerSeatRef, powers: WorldPowers): SeatEnvironment {
  const project = seatProject(seat, powers);
  if (project === undefined) {
    return { dir: requireRoot(powers, "home"), hasWorktree: false, preface: "" };
  }
  const repoRules = projectRepoRules(project, powers);
  if (Result.isFailure(repoRules)) {
    throw new RunnerError("RUNNER_ERROR", repoRules.failure);
  }
  materializeWorkspaceCacheFiles(repoRules.success, powers);
  const { missing, returned } = reposWithoutSeatWorktree(seat, repoRules.success, powers);
  const withReturned = (environment: SeatEnvironment): SeatEnvironment =>
    returned.length === 0
      ? environment
      : { ...environment, preface: `${environment.preface} ${returnedPreface(returned)}` };
  if (missing.length === 0) return withReturned(existingSeatEnvironment(seat, powers));
  const predecessors = predecessorBranches(seat, powers);
  const continued: { readonly repo: string; readonly base: string }[] = [];
  const repos = missing.map((repo): GitRepo => {
    const base = predecessorBase(predecessors, repo, powers);
    if (base !== undefined) continued.push({ repo: repo.id, base });
    return { id: repo.id, url: repo.remote, base: base ?? repo.defaultBranch };
  });
  gitWorkspace(powers, workspaceRoots(powers)).prepare({
    seat: seat.seat,
    branch: `seat/${seat.installation}/${seat.seat}`,
    repos,
  });
  const environment = withReturned(existingSeatEnvironment(seat, powers));
  return continued.length === 0
    ? environment
    : { ...environment, preface: `${environment.preface} ${continuedPreface(continued)}` };
}
