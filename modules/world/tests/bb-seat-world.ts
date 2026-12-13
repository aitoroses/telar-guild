import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type ShowCase,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { GIT_WORKSPACE_GRANT } from "telar/std";

/** Executables gitWorkspace runs; the fake world runs them for real inside its roots. */
const GIT_WORKSPACE_EXECUTABLES: ReadonlySet<string> = new Set(
  GIT_WORKSPACE_GRANT.map((grant) => grant.executable),
);

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Guild Test",
  GIT_AUTHOR_EMAIL: "guild@example.com",
  GIT_COMMITTER_NAME: "Guild Test",
  GIT_COMMITTER_EMAIL: "guild@example.com",
};

export const NOW_MS: number = Date.parse("2026-12-05T12:00:00.000Z");
export const MIN = 60_000;
const NOW = new Date(NOW_MS).toISOString();

export const ok = (stdout: string): WorldProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  startedAt: NOW,
  endedAt: NOW,
});

export const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" }).trim();

interface FakeThread {
  readonly id: string;
  readonly title: string;
  readonly status: "active" | "idle";
  readonly createdAt: number;
  readonly environmentPath?: string;
  readonly parentThreadId?: string | number;
  readonly lifecycleOwnerThreadId?: string;
}

export const OLD: number = NOW_MS - 20 * MIN;

export interface World {
  readonly roots: Readonly<Record<"config" | "home" | "repos" | "workspaces", string>>;
  readonly remote: string;
  readonly threads: FakeThread[];
  readonly bbCalls: WorldProcessRequest[];
  readonly gitCalls: WorldProcessRequest[];
  showStatus: "active" | "idle";
  spawnThrows: boolean;
  /** A bb call this returns true for exits 1. */
  failBb: (args: readonly string[]) => boolean;
  readonly powers: (read: {
    readonly cases?: readonly ShowCase[];
    readonly seats?: readonly FakeReadSeat[];
    readonly rules?: unknown;
  }) => WorldPowers;
}

const cleanups: (() => void)[] = [];
/** Removes every world created since the last call; each test file runs it in afterEach. */
export function removeWorlds(): void {
  for (const c of cleanups.splice(0)) c();
}

export function createWorld(): World {
  const raw = mkdtempSync(join(tmpdir(), "guild-seat-threads-"));
  cleanups.push(() => rmSync(raw, { recursive: true, force: true }));
  const root = realpathSync(raw);
  const roots = {
    config: join(root, "config"),
    home: join(root, "home"),
    repos: join(root, "repos"),
    workspaces: join(root, "workspaces"),
  };
  for (const dir of Object.values(roots)) mkdirSync(dir);
  const remote = join(root, "origin");
  mkdirSync(remote);
  git(remote, "init", "-q", "-b", "main");
  git(remote, "commit", "-q", "--allow-empty", "-m", "initial");

  const world: World = {
    roots,
    remote,
    threads: [],
    bbCalls: [],
    gitCalls: [],
    showStatus: "idle",
    spawnThrows: false,
    failBb: () => false,
    powers: (read) => ({
      roots,
      read: fakeRead(read),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (GIT_WORKSPACE_EXECUTABLES.has(req.executable)) {
          world.gitCalls.push(req);
          const out = spawnSync(req.executable, [...(req.args ?? [])], {
            cwd: req.cwd,
            env: GIT_ENV,
            input: req.stdin ?? "",
            encoding: "utf8",
          });
          return {
            exitCode: out.status ?? 1,
            stdout: out.stdout ?? "",
            stderr: out.stderr ?? "",
            startedAt: NOW,
            endedAt: NOW,
          };
        }
        world.bbCalls.push(req);
        const args = req.args ?? [];
        if (world.failBb(args)) return { ...ok(""), exitCode: 1, stderr: "bb failed" };
        const [group, sub, id] = args;
        if (group === "thread" && sub === "spawn") {
          const flag = (f: string): string | undefined => args[args.indexOf(f) + 1];
          const environmentPath = flag("--environment");
          let n = world.threads.length + 1;
          while (world.threads.some((t) => t.id === `thread-${n}`)) n += 1;
          const thread: FakeThread = {
            id: `thread-${n}`,
            title: flag("--title") ?? "",
            status: "active",
            createdAt: NOW_MS - MIN,
            ...(environmentPath !== undefined ? { environmentPath } : {}),
          };
          world.threads.push(thread);
          if (world.spawnThrows) throw new Error("runner:wake: process timed out after 10000ms");
          return ok(JSON.stringify({ id: thread.id }));
        }
        if (group === "thread" && sub === "list") {
          const parent = args.includes("--parent-thread")
            ? args[args.indexOf("--parent-thread") + 1]
            : undefined;
          return ok(
            JSON.stringify(
              world.threads
                .filter((t) => parent === undefined || t.parentThreadId === parent)
                .map((t) => ({ projectId: "p1", ...t, archivedAt: null, deletedAt: null })),
            ),
          );
        }
        if (group === "thread" && sub === "show") {
          return ok(JSON.stringify({ thread: { id, status: world.showStatus, archivedAt: null } }));
        }
        // bb's own effects: a re-parent moves the thread, an archive takes its descendants with it.
        if (group === "thread" && sub === "update" && args.includes("--parent-thread")) {
          const parentThreadId = args[args.indexOf("--parent-thread") + 1];
          const at = world.threads.findIndex((t) => t.id === id);
          const found = world.threads[at];
          if (found !== undefined && parentThreadId !== undefined) {
            world.threads[at] = { ...found, parentThreadId };
          }
        }
        if (group === "thread" && sub === "archive") {
          const gone = new Set([id]);
          for (let grew = true; grew;) {
            grew = false;
            for (const t of world.threads) {
              const owner = [t.parentThreadId, t.lifecycleOwnerThreadId];
              if (!gone.has(t.id) && owner.some((o) => typeof o === "string" && gone.has(o))) {
                gone.add(t.id);
                grew = true;
              }
            }
          }
          world.threads.splice(
            0,
            world.threads.length,
            ...world.threads.filter((t) => !gone.has(t.id)),
          );
        }
        return ok("{}");
      },
    }),
  };
  return world;
}

export const rulesFor = (remote: string) => ({
  projects: { shop: { repos: [{ id: "app", remote, defaultBranch: "main" }] } },
});

export const outcome: ShowCase = {
  id: "c-000010",
  protocol: "outcome",
  parent: null,
  scope: null,
  state: "open",
  phase: "open",
  data: { project: "shop", title: "Add checkout retry" },
};

export const builder = {
  installation: "acme",
  seat: "s-000007",
  role: "builder",
  binding: { kind: "case", case_id: "c-000010" } as const,
};
export const BUILDER_TITLE = "builder · shop · c-000010: Add checkout retry";

export const activeSeat = (
  id: string,
  holder?: Readonly<Record<string, string>>,
): FakeReadSeat => ({
  id,
  role: "builder",
  phase: "active",
  binding: { kind: "case", case: "c-000010" },
  eligibleFor: ["c-000010"],
  labels: {},
  ...(holder !== undefined ? { holder } : {}),
});

export const worktreeAdds = (w: World): number =>
  w.gitCalls.filter((c) => c.args?.[0] === "worktree" && c.args[1] === "add").length;
