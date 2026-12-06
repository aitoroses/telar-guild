import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type ShowCase,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { DEFAULT_GUILD_SEATING, bbRunner, deriveRunnerProcessGrants } from "../index.ts";

// Proof for guild outcome G-2 (c-000361), "an orphaned seat directory is renamed aside and a
// fresh worktree is prepared", written from its doneWhen, invariants and outOfScope before any
// build. It drives the bb runner's public wake on a real git remote with a fake bb, and asserts
// only what the host and the file system observe: the processes run, the derived guild grants,
// and the directories left under the workspaces root.

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Guild Test",
  GIT_AUTHOR_EMAIL: "guild@example.com",
  GIT_COMMITTER_NAME: "Guild Test",
  GIT_COMMITTER_EMAIL: "guild@example.com",
};

const NOW_MS = Date.parse("2026-12-05T12:00:00.000Z");
const NOW = new Date(NOW_MS).toISOString();
const SEAT_BRANCH = "seat/acme/s-000007";
const ORPHAN = /^app\.orphan-\d{8}T\d{6}Z$/;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" }).trim();

const ok = (stdout: string): WorldProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  startedAt: NOW,
  endedAt: NOW,
});

interface World {
  readonly roots: Readonly<Record<"config" | "home" | "repos" | "workspaces", string>>;
  readonly remote: string;
  readonly threads: { id: string; title: string; environmentPath?: string }[];
  readonly calls: WorldProcessRequest[];
  failWorktreeList: boolean;
  readonly powers: () => WorldPowers;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

const outcome: ShowCase = {
  id: "c-000010",
  protocol: "outcome",
  parent: null,
  scope: null,
  state: "open",
  phase: "open",
  data: { project: "shop", title: "Add checkout retry" },
};

const seat: FakeReadSeat = {
  id: "s-000007",
  role: "builder",
  phase: "active",
  binding: { kind: "case", case: "c-000010" },
  eligibleFor: ["c-000010"],
  labels: {},
};

const builder = {
  installation: "acme",
  seat: "s-000007",
  role: "builder",
  binding: { kind: "case", case_id: "c-000010" } as const,
};

function createWorld(): World {
  const raw = mkdtempSync(join(tmpdir(), "guild-orphan-proof-"));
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
  const rules = {
    projects: { shop: { repos: [{ id: "app", remote, defaultBranch: "main" }] } },
  };

  const world: World = {
    roots,
    remote,
    threads: [],
    calls: [],
    failWorktreeList: false,
    powers: () => ({
      roots,
      read: fakeRead({ cases: [outcome], rules, seats: [seat] }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        world.calls.push(req);
        const args = req.args ?? [];
        if (req.executable !== "bb") {
          if (
            world.failWorktreeList &&
            req.executable === "git" &&
            args[0] === "worktree" &&
            args[1] === "list"
          ) {
            return {
              exitCode: 128,
              stdout: "",
              stderr: "fatal: injected",
              startedAt: NOW,
              endedAt: NOW,
            };
          }
          const out = spawnSync(req.executable, [...args], {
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
        const [group, sub, id] = args;
        if (group === "thread" && sub === "spawn") {
          const flag = (f: string): string | undefined => args[args.indexOf(f) + 1];
          const environmentPath = flag("--environment");
          const thread = {
            id: `thread-${world.threads.length + 1}`,
            title: flag("--title") ?? "",
            ...(environmentPath !== undefined ? { environmentPath } : {}),
          };
          world.threads.push(thread);
          return ok(JSON.stringify({ id: thread.id }));
        }
        if (group === "thread" && sub === "list") {
          return ok(
            JSON.stringify(
              world.threads.map((t) => ({
                projectId: "p1",
                status: "active",
                createdAt: NOW_MS - 60_000,
                ...t,
                archivedAt: null,
                deletedAt: null,
              })),
            ),
          );
        }
        if (group === "thread" && sub === "section") {
          return ok(id === "list" ? "[]" : JSON.stringify({ id: "sec_1", name: "acme" }));
        }
        if (group === "thread" && sub === "show") {
          return ok(JSON.stringify({ thread: { id, status: "idle", archivedAt: null } }));
        }
        return ok("{}");
      },
    }),
  };
  return world;
}

// A wake of a seat with no live thread, as the host runs it after a restart.
const wake = (w: World): string => {
  w.threads.length = 0;
  return bbRunner.wake({ seat: builder, prompt: "build", options: { project: "p1" } }, w.powers())
    .ref;
};

const seatDir = (w: World): string => join(w.roots.workspaces, "s-000007");
const appDir = (w: World): string => join(seatDir(w), "app");
const orphans = (w: World): string[] =>
  readdirSync(seatDir(w)).filter((name) => name.startsWith("app.") || ORPHAN.test(name));
const worktreeAdds = (w: World): number =>
  w.calls.filter((c) => c.executable === "git" && c.args?.[0] === "worktree" && c.args[1] === "add")
    .length;
const fetches = (w: World): number =>
  w.calls.filter((c) => c.executable === "git" && c.args?.[0] === "fetch").length;
const mvCalls = (w: World): WorldProcessRequest[] => w.calls.filter((c) => c.executable === "mv");

// Prunes the worktree's admin entry under the repo's git dir, as happened to s-000294.
function pruneAdminEntry(dir: string): void {
  const gitDir = git(dir, "rev-parse", "--git-dir");
  const admin = isAbsolute(gitDir) ? gitDir : resolve(dir, gitDir);
  expect(admin).toMatch(/[/\\]worktrees[/\\][^/\\]+$/);
  rmSync(admin, { recursive: true, force: true });
  expect(spawnSync("git", ["-C", dir, "rev-parse", "--git-dir"], { env: GIT_ENV }).status).not.toBe(
    0,
  );
}

describe("G-2 an orphaned seat directory is renamed aside and a fresh worktree is prepared", () => {
  it("P1 a seat directory whose admin entry was pruned is renamed to <dir>.orphan-<UTC> and a fresh worktree is prepared", () => {
    const w = createWorld();
    wake(w);
    writeFileSync(join(appDir(w), "keep.txt"), "seat work in progress\n");
    pruneAdminEntry(appDir(w));

    expect(() => wake(w)).not.toThrow();

    expect(git(appDir(w), "rev-parse", "--abbrev-ref", "HEAD")).toBe(SEAT_BRANCH);
    const renamed = orphans(w);
    expect(renamed).toHaveLength(1);
    expect(renamed[0]).toMatch(ORPHAN);
    expect(readFileSync(join(seatDir(w), renamed[0] ?? "", "keep.txt"), "utf8")).toBe(
      "seat work in progress\n",
    );
    expect(existsSync(join(appDir(w), "keep.txt"))).toBe(false);
    expect(worktreeAdds(w)).toBe(2);
  });

  it("P2 the orphan path only renames: nothing under the workspaces root is deleted, and mv never overwrites", () => {
    const w = createWorld();
    wake(w);
    mkdirSync(join(appDir(w), "nested"));
    writeFileSync(join(appDir(w), "nested", "a.txt"), "a\n");
    writeFileSync(join(appDir(w), "b.txt"), "b\n");
    pruneAdminEntry(appDir(w));
    const before = w.calls.length;

    wake(w);

    const renamed = orphans(w);
    expect(renamed).toHaveLength(1);
    const kept = join(seatDir(w), renamed[0] ?? "");
    expect(readFileSync(join(kept, "nested", "a.txt"), "utf8")).toBe("a\n");
    expect(readFileSync(join(kept, "b.txt"), "utf8")).toBe("b\n");
    const ran = w.calls.slice(before).filter((c) => c.executable !== "bb");
    expect(ran.map((c) => c.executable).filter((e) => e !== "git" && e !== "mv")).toEqual([]);
    expect(
      ran.filter(
        (c) =>
          c.executable === "git" &&
          (c.args?.[0] === "clean" ||
            (c.args?.[0] === "worktree" && (c.args[1] === "remove" || c.args[1] === "move"))),
      ),
    ).toEqual([]);
    expect(mvCalls(w).length).toBeGreaterThan(0);
    for (const mv of mvCalls(w)) expect(mv.args?.slice(0, 2)).toEqual(["-n", "--"]);
  });

  it("P3 a valid worktree is never renamed, even when git worktree list fails", () => {
    const w = createWorld();
    wake(w);
    git(appDir(w), "commit", "-q", "--allow-empty", "-m", "seat work");
    const head = git(appDir(w), "rev-parse", "HEAD");
    w.failWorktreeList = true;

    try {
      wake(w);
    } catch {
      // The invariant is about the directory, not whether this wake succeeds.
    }

    expect(orphans(w)).toEqual([]);
    expect(mvCalls(w)).toEqual([]);
    expect(git(appDir(w), "rev-parse", "HEAD")).toBe(head);
    expect(git(appDir(w), "rev-parse", "--abbrev-ref", "HEAD")).toBe(SEAT_BRANCH);
  });

  it("P4 a seat whose worktree is valid wakes exactly as today: no mv, no extra fetch or worktree add", () => {
    const w = createWorld();
    wake(w);
    git(appDir(w), "commit", "-q", "--allow-empty", "-m", "seat work");
    const head = git(appDir(w), "rev-parse", "HEAD");
    const adds = worktreeAdds(w);
    const fetched = fetches(w);

    wake(w);

    expect(git(appDir(w), "rev-parse", "HEAD")).toBe(head);
    expect(mvCalls(w)).toEqual([]);
    expect(worktreeAdds(w)).toBe(adds);
    expect(fetches(w)).toBe(fetched);
    expect(orphans(w)).toEqual([]);
  });

  it("P5 the derived guild grants admit every process the orphan wake runs, and mv only with -n --", () => {
    const w = createWorld();
    wake(w);
    pruneAdminEntry(appDir(w));
    wake(w);

    const { guild } = deriveRunnerProcessGrants(DEFAULT_GUILD_SEATING);
    const mvGrants = guild.filter((g) => g.executable === "mv");
    expect(mvGrants.map((g): readonly string[] => g.argsPrefix ?? [])).toEqual([["-n", "--"]]);
    const admitted = (req: WorldProcessRequest): boolean =>
      guild.some(
        (g) =>
          g.executable === req.executable &&
          (g.argsPrefix ?? []).every((arg, i) => (req.args ?? [])[i] === arg),
      );
    const refused = w.calls
      .filter((c) => !admitted(c))
      .map((c) => [c.executable, ...(c.args ?? [])].join(" "));
    expect(refused).toEqual([]);
  });
});
