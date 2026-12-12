import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { expect } from "vitest";
import {
  PowerError,
  RunnerError,
  fakeRead,
  type FakeReadSeat,
  type ShowCase,
  type WorldFilesPower,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { GIT_WORKSPACE_GRANT } from "telar/std";
/** Executables gitWorkspace runs; the fake world runs them for real inside its roots. */
export const GIT_WORKSPACE_EXECUTABLES: ReadonlySet<string> = new Set(
  GIT_WORKSPACE_GRANT.map((grant) => grant.executable),
);

export const GIT_ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Guild Test",
  GIT_AUTHOR_EMAIL: "guild@example.com",
  GIT_COMMITTER_NAME: "Guild Test",
  GIT_COMMITTER_EMAIL: "guild@example.com",
};

export function gitOutput(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" }).trim();
}

export const fakeBbShowJson = (
  o: { id?: string; status?: string; archivedAt?: number | null; deletedAt?: number | null } = {},
): string => {
  const status = o.status ?? "active";
  return JSON.stringify({
    thread: {
      id: o.id ?? "thread-fake-1",
      projectId: "proj_fake_1",
      environmentId: "env_fake_1",
      providerId: "acp-antigravity",
      title: "telar acme s-000001 · lead",
      status,
      parentThreadId: null,
      archivedAt: o.archivedAt ?? null,
      deletedAt: o.deletedAt ?? null,
      createdAt: 1796035096770,
      updatedAt: 1796042070939,
      runtime: { displayStatus: status },
    },
  });
};

export function processResult(exitCode: number, stdout: string, stderr = ""): WorldProcessResult {
  const at = "2026-11-30T10:00:00.000Z";
  return { exitCode, stdout, stderr, startedAt: at, endedAt: at };
}

export function testRunBb(
  _options: unknown,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string },
): string {
  const out = powers.process({
    executable: "bb",
    args,
    ...(extra?.stdin !== undefined ? { stdin: extra.stdin } : {}),
  });
  if (out.exitCode !== 0) throw new RunnerError("RUNNER_ERROR", out.stderr);
  return out.stdout;
}

export function timedResult(
  at: string,
  exitCode: number,
  stdout: string,
  stderr = "",
): WorldProcessResult {
  return { exitCode, stdout, stderr, startedAt: at, endedAt: at };
}

// A routed chief-of-staff on its second rotation whose last turn ended at `endedAt`.
export const routedCosHolder = (endedAt: string): Record<string, string> => ({
  runner: "bb",
  thread: "thread-1",
  account: "claude-1",
  routedAccount: "claude-1",
  routedPrefer: "claude-1",
  provider: "acp-claude-1",
  model: "(none)",
  routedModel: "(none)",
  effort: "(none)",
  routedEffort: "(none)",
  pollThread: "thread-1",
  rotations: "2",
  pollRecentTurns: JSON.stringify([
    { id: "t-1", startedAt: "2026-11-30T07:00:00.000Z", endedAt, hasFixedUsd: false },
  ]),
});

export function makeCase(
  id: string,
  protocol: string,
  data: Readonly<Record<string, unknown>>,
): ShowCase {
  return {
    id,
    protocol,
    parent: null,
    scope: null,
    state: "open",
    phase: "open",
    data,
  };
}

export function flagArgOf(args: readonly string[] | undefined, flag: string): string | undefined {
  if (args === undefined) return undefined;
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

export const envArgOf = (args: readonly string[] | undefined): string | undefined =>
  flagArgOf(args, "--environment");

export const projectArgOf = (args: readonly string[] | undefined): string | undefined =>
  flagArgOf(args, "--project");

export interface WorkspaceBox {
  readonly roots: {
    readonly config: string;
    readonly home: string;
    readonly repos: string;
    readonly workspaces: string;
  };
  readonly origin: (name: string, defaultBranch?: string) => string;
  readonly bbCalls: WorldProcessRequest[];
  readonly gitCalls: WorldProcessRequest[];
  readonly powers: (input?: {
    readonly cases?: readonly ShowCase[];
    readonly seats?: readonly FakeReadSeat[];
    readonly rules?: unknown;
  }) => WorldPowers;
  readonly cleanup: () => void;
}

const within = (base: string, target: string): boolean => {
  const rel = relative(base, target);
  return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
};

/** The nearest path at or above `target` that exists, a dangling symbolic link included. */
const existingAncestor = (target: string): string => {
  for (let at = target; ; at = dirname(at)) {
    try {
      lstatSync(at);
      return at;
    } catch {
      if (at === dirname(at)) return at;
    }
  }
};

/** A files power on disk over the box roots, so gitWorkspace's file acts and its real git agree. */
function diskFiles(roots: Readonly<Record<string, string>>): WorldFilesPower {
  const at = (root: string, path = ""): string => {
    const base = roots[root];
    if (base === undefined) {
      throw new PowerError("GRANT_REFUSED", `root ${JSON.stringify(root)} is not granted`);
    }
    const target = resolve(base, path);
    if (
      !within(base, target) ||
      !within(realpathSync(base), realpathSync(existingAncestor(target)))
    ) {
      throw new PowerError("GRANT_REFUSED", `path escapes granted root: ${path}`);
    }
    return target;
  };
  return {
    read: (root, path) => {
      const file = at(root, path);
      return existsSync(file) ? readFileSync(file, "utf8") : undefined;
    },
    write: (root, path, content) => {
      const file = at(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    },
    remove: (root, path) => {
      const file = at(root, path);
      if (!existsSync(file)) return false;
      rmSync(file);
      return true;
    },
    removeDir: (root, path) => {
      const dir = at(root, path);
      if (dir === at(root) || !existsSync(dir)) return false;
      rmSync(dir, { recursive: true, force: true });
      return true;
    },
    checkWritable: (root, path) => {
      at(root, path);
    },
  };
}

export function createWorkspaceBox(): WorkspaceBox {
  const rawDir = mkdtempSync(join(tmpdir(), "guild-bb-ws-"));
  const root = realpathSync(rawDir);
  const roots = {
    config: join(root, "config"),
    home: join(root, "home"),
    repos: join(root, "repos"),
    workspaces: join(root, "workspaces"),
  };
  mkdirSync(roots.config);
  mkdirSync(roots.home);
  mkdirSync(roots.repos);
  mkdirSync(roots.workspaces);

  const bbCalls: WorldProcessRequest[] = [];
  const gitCalls: WorldProcessRequest[] = [];
  let threadSeq = 0;

  const origin = (name: string, defaultBranch = "main"): string => {
    const dir = join(root, "origins", name);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      gitOutput(dir, "init", "-q", "-b", defaultBranch);
      gitOutput(dir, "commit", "-q", "--allow-empty", "-m", "initial");
    }
    return dir;
  };

  const powers = (
    input: {
      readonly cases?: readonly ShowCase[];
      readonly seats?: readonly FakeReadSeat[];
      readonly rules?: unknown;
    } = {},
  ): WorldPowers => ({
    roots,
    read: fakeRead(input),
    files: diskFiles(roots),
    network() {
      throw new Error("the bb runner makes no network call");
    },
    process(req): WorldProcessResult {
      if (GIT_WORKSPACE_EXECUTABLES.has(req.executable)) {
        gitCalls.push(req);
        const cwd = req.cwd ?? "";
        const inside = [roots.repos, roots.workspaces].some(
          (r) => cwd === r || cwd.startsWith(`${r}/`),
        );
        if (!inside) throw new Error(`CWD_OUTSIDE_ROOTS ${cwd}`);
        const startedAt = new Date().toISOString();
        const out = spawnSync(req.executable, [...(req.args ?? [])], {
          cwd,
          env: GIT_ENV,
          input: req.stdin ?? "",
          encoding: "utf8",
        });
        return {
          exitCode: out.status ?? 1,
          stdout: out.stdout,
          stderr: out.stderr,
          startedAt,
          endedAt: new Date().toISOString(),
        };
      }
      if (req.executable === "telar") return processResult(1, "", "telar unavailable");
      bbCalls.push(req);
      const [group, sub] = req.args ?? [];
      if (group === "project" && sub === "create") {
        return processResult(0, JSON.stringify({ id: "proj-auto-1" }));
      }
      if (group === "thread" && sub === "spawn") {
        threadSeq += 1;
        return processResult(0, JSON.stringify({ id: `thread-${threadSeq}` }));
      }
      // Another seat's thread is still unarchived in the project, so `end` keeps the project.
      if (group === "thread" && sub === "list" && req.args?.includes("--project") === true) {
        return processResult(0, '[{"id":"thread-other"}]');
      }
      return processResult(0, "{}");
    },
  });

  return {
    roots,
    origin,
    bbCalls,
    gitCalls,
    powers,
    cleanup: () => rmSync(rawDir, { recursive: true, force: true }),
  };
}

// A wake whose only bb call is the spawn, with no section: returns the spawn's args.
export function onlySpawn(calls: readonly WorldProcessRequest[]): readonly string[] | undefined {
  expect(calls.map((c) => c.args?.slice(0, 3))).toEqual([["thread", "spawn", "--json"]]);
  expect(calls[0]?.args).not.toContain("--section");
  return calls[0]?.args;
}
