import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type ShowCase,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { GIT_WORKSPACE_GRANT, gitWorkspace } from "telar/std";
import { GUILD_ACP_RUNTIME_ID, bbRunner, guildAcpRuntime } from "../index.ts";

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

const NOW_MS = Date.parse("2026-12-05T12:00:00.000Z");
const MIN = 60_000;
const NOW = new Date(NOW_MS).toISOString();

const ok = (stdout: string): WorldProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  startedAt: NOW,
  endedAt: NOW,
});

const git = (cwd: string, ...args: string[]): string =>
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

const OLD = NOW_MS - 20 * MIN;

interface World {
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
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function createWorld(): World {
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

const rulesFor = (remote: string) => ({
  projects: { shop: { repos: [{ id: "app", remote, defaultBranch: "main" }] } },
});

// A routed seat whose last turn ended two cache lifetimes ago: its next wake compacts.
const CACHE_TTL_MS = 60 * MIN;
const routedRules = (role: string, rest: object = {}) => ({
  ...rest,
  accounts: [{ id: "claude-1", provider: "acp-claude-1", enabled: true, cacheTtlMs: CACHE_TTL_MS }],
  routing: [{ match: { role }, prefer: { account: "claude-1" } }],
});
// The route now prefers another account: the seat's next wake moves it to a new thread.
const movedRules = (role: string) => ({
  accounts: [
    { id: "claude-1", provider: "acp-claude-1", enabled: true },
    { id: "claude-2", provider: "acp-claude-2", enabled: true },
  ],
  routing: [{ match: { role }, prefer: { account: "claude-2" } }],
});
const idleRoutedHolder = (thread: string): Readonly<Record<string, string>> => ({
  runner: "bb",
  thread,
  pollThread: thread,
  account: "claude-1",
  routedAccount: "claude-1",
  routedPrefer: "claude-1",
  provider: "acp-claude-1",
  model: "(none)",
  routedModel: "(none)",
  effort: "(none)",
  routedEffort: "(none)",
  pollRecentTurns: JSON.stringify([
    {
      id: "t-1",
      startedAt: new Date(NOW_MS - 3 * CACHE_TTL_MS).toISOString(),
      endedAt: new Date(NOW_MS - 2 * CACHE_TTL_MS).toISOString(),
      hasFixedUsd: false,
    },
  ]),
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

const builder = {
  installation: "acme",
  seat: "s-000007",
  role: "builder",
  binding: { kind: "case", case_id: "c-000010" } as const,
};
const BUILDER_TITLE = "builder · shop · c-000010: Add checkout retry";

const activeSeat = (id: string, holder?: Readonly<Record<string, string>>): FakeReadSeat => ({
  id,
  role: "builder",
  phase: "active",
  binding: { kind: "case", case: "c-000010" },
  eligibleFor: ["c-000010"],
  labels: {},
  ...(holder !== undefined ? { holder } : {}),
});

const ops = (calls: readonly WorldProcessRequest[]): string[] =>
  calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`);
const worktreeAdds = (w: World): number =>
  w.gitCalls.filter((c) => c.args?.[0] === "worktree" && c.args[1] === "add").length;

const leftoverThread = (id: string, parentThreadId?: string, lifecycleOwnerThreadId?: string) => ({
  id,
  title: `reviewer · shop · ${id}`,
  status: "idle" as const,
  createdAt: OLD,
  ...(parentThreadId !== undefined ? { parentThreadId } : {}),
  ...(lifecycleOwnerThreadId !== undefined ? { lifecycleOwnerThreadId } : {}),
});

const verb = (w: World, v: string): unknown[] =>
  w.bbCalls.filter((c) => c.args?.[0] === "thread" && c.args[1] === v).map((c) => c.args?.[2]);
const parentsSet = (w: World): string[] =>
  w.bbCalls
    .filter((c) => c.args?.[1] === "update" && c.args.includes("--parent-thread"))
    .map((c) => `${c.args?.[2]}->${c.args?.[c.args.indexOf("--parent-thread") + 1]}`);
const refusedWith = (out: unknown, text: string): void => {
  expect(out).toBeInstanceOf(RunnerError);
  expect(out instanceof RunnerError ? out.message : "").toContain(text);
};
const healthy = (w: World): void => {
  w.failBb = () => false;
};
// The seat's threads: the one it holds (thr_old) and every thread the runner spawned.
const seatThreads = (w: World): string[] =>
  w.threads.map((t) => t.id).filter((id) => id === "thr_old" || id.startsWith("thread-"));
const parentOf = (w: World, id: string): unknown =>
  w.threads.find((t) => t.id === id)?.parentThreadId;
const withChildren = (): World => {
  const w = createWorld();
  w.threads.push(
    { ...leftoverThread("thr_old"), title: "lead (held)" },
    leftoverThread("thr_mid", "thr_old"),
    leftoverThread("thr_grandkid", "thr_mid"),
    {
      ...leftoverThread("thr_person", "thr_old"),
      title: "Design chat",
    },
  );
  return w;
};

const SEAT = "refs/heads/seat/acme/s-000007";
/** A world whose seat worktree exists, with one seat commit on its branch. */
const seated = () => {
  const w = createWorld();
  const read = { cases: [outcome], rules: rulesFor(w.remote), seats: [activeSeat("s-000007")] };
  const wake = (powers: WorldPowers = w.powers(read)): unknown => {
    w.threads.length = 0;
    try {
      return bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: builder,
          prompt: "build",
          options: { project: "p1" },
        },
        powers,
      );
    } catch (err) {
      return err;
    }
  };
  const dir = join(w.roots.workspaces, "s-000007", "app");
  wake();
  git(dir, "commit", "-q", "--allow-empty", "-m", "seat work");
  return { w, read, wake, dir };
};
const refusal = (out: unknown): RunnerError | undefined =>
  out instanceof RunnerError && out.code === "WORKSPACE_FOREIGN_BRANCH" ? out : undefined;
const lastPrompt = (w: World): string =>
  w.bbCalls.filter((c) => c.args?.[0] === "thread" && c.args[1] === "spawn").at(-1)?.stdin ?? "";
const refs = (dir: string, ...names: string[]): string[] =>
  names.map((name) => git(dir, "rev-parse", name));

describe("guild/runner/bb one thread per seat", () => {
  it("T1 adopts the thread of a timed-out spawn instead of spawning a second one", () => {
    const w = createWorld();
    const read = { cases: [outcome], rules: rulesFor(w.remote), seats: [activeSeat("s-000007")] };
    w.spawnThrows = true;
    expect(() =>
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: builder,
          prompt: "build",
          options: { project: "p1" },
        },
        w.powers(read),
      ),
    ).toThrow("timed out");
    w.spawnThrows = false;

    const woke = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: builder,
        prompt: "build again",
        options: { project: "p1" },
      },
      w.powers(read),
    );

    expect(woke).toEqual({
      ref: "thread-1",
      state: "working",
      holder: { runner: "bb", thread: "thread-1" },
    });
    expect(w.threads.map((t) => t.title)).toEqual([BUILDER_TITLE]);
    expect(ops(w.bbCalls).filter((o) => o === "thread spawn")).toHaveLength(1);
    const tells = w.bbCalls.filter((c) => c.args?.[1] === "tell");
    expect(tells.map((c) => c.args?.[2])).toEqual(["thread-1"]);
    expect(tells[0]?.stdin).toBe(
      "Work directly in this seat worktree on its seat branch; do not copy the repo elsewhere or check out another branch.\n\nbuild again",
    );
    expect(worktreeAdds(w)).toBe(1);
  });

  it("T2 a spawn never archives another seat's thread it cannot see, and archives only its own idle childless duplicates", () => {
    const w = createWorld();
    const rules = rulesFor(w.remote);
    const otherDir =
      gitWorkspace(w.powers({ rules }), w.roots).prepare({
        seat: "s-000003",
        branch: "seat/acme/s-000003",
        repos: [{ id: "app", url: w.remote, base: "main" }],
      }).repos[0]?.dir ?? "";
    expect(existsSync(otherDir)).toBe(true);
    const ownDir = join(w.roots.workspaces, "s-000007", "app");
    const ownDuplicate = (id: string) => ({
      id,
      title: BUILDER_TITLE,
      status: "idle" as const,
      createdAt: OLD,
      environmentPath: ownDir,
    });
    w.threads.push(
      {
        id: "thr_other",
        title: "reviewer · shop · c-000009",
        status: "idle",
        createdAt: OLD,
        environmentPath: otherDir,
      },
      ownDuplicate("thr_dup"),
      ownDuplicate("thr_dupparent"),
      { ...leftoverThread("thr_dupkid", "thr_dupparent"), environmentPath: otherDir },
      { ...ownDuplicate("thr_duprunning"), status: "active" },
    );

    // The spawning seat's view lists only itself: s-000003, which holds thr_other, is invisible.
    bbRunner.wake(
      { debts: [], continuing: false, seat: builder, prompt: "build", options: { project: "p1" } },
      w.powers({ cases: [outcome], rules, seats: [activeSeat("s-000007")] }),
    );

    expect(w.bbCalls.filter((c) => c.args?.[1] === "archive").map((c) => c.args?.[2])).toEqual([
      "thr_dup",
    ]);
    expect(existsSync(otherDir)).toBe(true);
    expect(ops(w.bbCalls).filter((o) => o === "thread spawn")).toHaveLength(1);
  });

  it("T10 a malformed thread relation in the listing archives nothing", () => {
    const w = createWorld();
    w.threads.push(
      {
        id: "thr_dup",
        title: BUILDER_TITLE,
        status: "idle",
        createdAt: OLD,
        environmentPath: join(w.roots.workspaces, "s-000007", "app"),
      },
      { ...leftoverThread("thr_kid"), parentThreadId: 7 },
    );

    bbRunner.wake(
      { debts: [], continuing: false, seat: builder, prompt: "build", options: { project: "p1" } },
      w.powers({ cases: [outcome], rules: rulesFor(w.remote), seats: [activeSeat("s-000007")] }),
    );

    expect(w.bbCalls.filter((c) => c.args?.[1] === "archive")).toEqual([]);
  });

  it("T3 an account move re-parents every child of the old thread, held or not, before archiving it", () => {
    const w = createWorld();
    w.threads.push(
      {
        id: "thr_childheld",
        title: "builder · shop · c-1",
        status: "idle",
        createdAt: OLD,
        parentThreadId: "thr_old",
      },
      {
        id: "thr_childleft",
        title: "builder · shop · c-2",
        status: "idle",
        createdAt: OLD,
        parentThreadId: "thr_old",
      },
    );
    const lead = {
      installation: "acme",
      seat: "s-000002",
      role: "lead",
      binding: { kind: "all" } as const,
    };
    const holder = idleRoutedHolder("thr_old");

    const woke = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: lead,
        prompt: "go",
        ref: "thr_old",
        options: { project: "p1" },
      },
      w.powers({
        rules: movedRules("lead"),
        seats: [
          { ...activeSeat("s-000002", holder), role: "lead", binding: { kind: "all" } },
          activeSeat("s-000005", { thread: "thr_childheld" }),
        ],
      }),
    );

    expect(woke.ref).toBe("thread-3");
    const reparented = w.bbCalls.filter((c) => c.args?.[1] === "update").map((c) => c.args?.[2]);
    expect(reparented).toEqual(["thr_childheld", "thr_childleft"]);
    expect(w.bbCalls.filter((c) => c.args?.[1] === "archive").map((c) => c.args?.[2])).toEqual([
      "thr_old",
    ]);
  });

  it("T4 tells without compacting while the held thread is active, idle past its cache TTL", () => {
    const w = createWorld();
    w.showStatus = "active";
    const architect = {
      installation: "acme",
      seat: "s-arch",
      role: "architect",
      binding: { kind: "all" } as const,
    };
    const seats = [
      {
        ...activeSeat("s-arch", idleRoutedHolder("thr_busy")),
        role: "architect",
        binding: { kind: "all" } as const,
      },
    ];
    const woke = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: architect,
        prompt: "next",
        ref: "thr_busy",
        options: { project: "p1" },
      },
      w.powers({ rules: routedRules("architect", rulesFor(w.remote)), seats }),
    );
    expect(woke.ref).toBe("thr_busy");
    expect(ops(w.bbCalls)).not.toContain("thread spawn");
    const tells = w.bbCalls.filter((c) => c.args?.[1] === "tell");
    expect(tells.map((c) => c.args?.[2])).toEqual(["thr_busy"]);
    expect(tells[0]?.args).not.toContain("--compact-first");
  });

  describe("T5 a wake keeps the seat's own worktree and returns it to its branch", () => {
    it("reuses the worktree on its seat branch or detached, with no return", () => {
      const { w, wake, dir } = seated();
      const head = git(dir, "rev-parse", "HEAD");
      const calls = w.gitCalls.length;
      wake();
      expect(git(dir, "rev-parse", "HEAD")).toBe(head);
      git(dir, "checkout", "-q", "--detach", head);
      wake();
      expect(git(dir, "rev-parse", "HEAD")).toBe(head);
      expect(worktreeAdds(w)).toBe(1);
      expect(w.gitCalls.filter((c) => c.args?.[0] === "fetch")).toHaveLength(1);
      expect(
        w.gitCalls.slice(calls).map((c) => c.args?.[0]),
        "a kept worktree costs no git call beyond the listing",
      ).toEqual(["worktree", "worktree"]);
    });

    it("returns a worktree on a new branch to the seat branch, keeping every change", () => {
      const { w, wake, dir } = seated();
      git(dir, "checkout", "-q", "-b", "feat/other");
      writeFileSync(join(dir, "done.txt"), "committed\n");
      git(dir, "add", "done.txt");
      git(dir, "commit", "-q", "-m", "work on the wrong branch");
      writeFileSync(join(dir, "done.txt"), "edited\n");
      writeFileSync(join(dir, "new.txt"), "untracked\n");
      const status = git(dir, "status", "--porcelain");
      const [other] = refs(dir, "refs/heads/feat/other");
      const calls = w.gitCalls.length;

      expect(refusal(wake())).toBeUndefined();

      expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
      expect(refs(dir, SEAT, "refs/heads/feat/other")).toEqual([other, other]);
      expect(git(dir, "status", "--porcelain")).toBe(status);
      expect(readFileSync(join(dir, "done.txt"), "utf8")).toBe("edited\n");
      const verbs = w.gitCalls.slice(calls).map((c) => c.args?.[0]);
      expect(verbs).not.toContain("fetch");
      expect(verbs).not.toContain("push");
      expect(worktreeAdds(w)).toBe(1);
      expect(lastPrompt(w)).toContain(
        "The wake returned repo app from branch feat/other to this seat's branch seat/acme/s-000007 at the same commit, with uncommitted changes kept; feat/other is left as it was.",
      );
    });

    it("gives the ACP runtime's turn the same return and its sentence as prompt prefix", () => {
      const { w, read, dir } = seated();
      git(dir, "checkout", "-q", "-b", "feat/other");
      const profile = {
        runtime: GUILD_ACP_RUNTIME_ID,
        account: "a",
        cfg: { executable: "example" },
      } as const;
      const input = { seat: builder, profile, prompt: "build", workspace: "", session: "" };

      const spec = guildAcpRuntime.start(input, w.powers(read));

      expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
      expect(spec.promptPrefix).toContain(
        "The wake returned repo app from branch feat/other to this seat's branch seat/acme/s-000007",
      );
    });

    it("converges on the next wake when renaming HEAD fails after the seat branch moved", () => {
      const { w, read, wake, dir } = seated();
      git(dir, "checkout", "-q", "-b", "feat/other");
      git(dir, "commit", "-q", "--allow-empty", "-m", "more");
      const [other] = refs(dir, "HEAD");
      const powers = w.powers(read);
      const failing: WorldPowers = {
        ...powers,
        process: (req) =>
          req.args?.[0] === "symbolic-ref"
            ? { ...ok(""), exitCode: 1, stderr: "symbolic-ref failed" }
            : powers.process(req),
      };

      const out = wake(failing);
      expect(out instanceof RunnerError && out.code).toBe("RUNNER_ERROR");
      expect(refs(dir, SEAT)).toEqual([other]);
      expect(git(dir, "symbolic-ref", "HEAD")).toBe("refs/heads/feat/other");

      expect(refusal(wake())).toBeUndefined();
      expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
      expect(refs(dir, SEAT)).toEqual([other]);
    });

    it("fails closed on diverged history, naming both branches and the repair", () => {
      const { wake, dir } = seated();
      git(dir, "commit", "-q", "--allow-empty", "-m", "second seat commit");
      git(dir, "checkout", "-q", "-b", "feat/side", "HEAD~1");
      git(dir, "commit", "-q", "--allow-empty", "-m", "side work");
      const before = refs(dir, "HEAD", SEAT, "refs/heads/feat/side");

      const refused = refusal(wake());
      expect(refused?.message).toContain("is on refs/heads/feat/side, and " + SEAT);
      expect(refused?.message).toContain("is not an ancestor of it; nothing was changed");
      expect(refused?.message).toContain("git switch seat/acme/s-000007");
      expect(refs(dir, "HEAD", SEAT, "refs/heads/feat/side")).toEqual(before);
      expect(git(dir, "symbolic-ref", "HEAD")).toBe("refs/heads/feat/side");
    });

    it("fails closed when the seat branch is missing", () => {
      const { wake, dir } = seated();
      git(dir, "checkout", "-q", "-b", "feat/other");
      git(dir, "branch", "-q", "-D", "seat/acme/s-000007");

      expect(refusal(wake())?.message).toContain(`${SEAT} is missing; nothing was changed`);
      expect(git(dir, "symbolic-ref", "HEAD")).toBe("refs/heads/feat/other");
    });
  });
  describe("T6 an account move leaves the seat exactly one unarchived thread", () => {
    const lead = {
      installation: "acme",
      seat: "s-000002",
      role: "lead",
      binding: { kind: "all" } as const,
    };
    const rotate = (w: World, others: readonly FakeReadSeat[] = []): unknown => {
      try {
        return bbRunner.wake(
          {
            debts: [],
            continuing: false,
            seat: lead,
            prompt: "go",
            ref: "thr_old",
            options: { project: "p1" },
          },
          w.powers({
            rules: movedRules("lead"),
            seats: [
              ...others,
              {
                ...activeSeat("s-000002", idleRoutedHolder("thr_old")),
                role: "lead",
                binding: { kind: "all" },
              },
            ],
          }),
        );
      } catch (err) {
        return err;
      }
    };
    it("re-parents only the old thread's children, then stops and archives it", () => {
      const w = withChildren();
      const out = rotate(w);
      const [only] = seatThreads(w);
      expect(seatThreads(w)).toHaveLength(1);
      expect(out).toMatchObject({ ref: only });
      expect(parentsSet(w)).toEqual([`thr_mid->${only}`, `thr_person->${only}`]);
      expect(verb(w, "stop")).toEqual(["thr_old"]);
      expect(verb(w, "archive")).toEqual(["thr_old"]);
      expect(w.threads.map((t) => t.id)).toContain("thr_grandkid");
    });

    it("keeps the seat on the old thread, spawning nothing, when a child has it as lifecycle owner", () => {
      const w = createWorld();
      w.threads.push(leftoverThread("thr_owned", undefined, "thr_old"));
      refusedWith(rotate(w), "thr_owned has thr_old as lifecycle owner");
      expect(verb(w, "spawn")).toEqual([]);
      expect([...verb(w, "stop"), ...verb(w, "archive")]).toEqual([]);
    });

    it("keeps the seat on the old thread, spawning nothing, when the listing fails", () => {
      const w = withChildren();
      w.failBb = (args) => args[0] === "thread" && args[1] === "list";
      refusedWith(rotate(w), "bb thread list failed");
      expect(verb(w, "spawn")).toEqual([]);
      expect([...verb(w, "stop"), ...verb(w, "archive")]).toEqual([]);
    });

    it("keeps one thread when a re-parent fails: children back, replacement archived, old not stopped", () => {
      const w = withChildren();
      w.failBb = (args) => args[1] === "update" && args[2] === "thr_person";
      refusedWith(rotate(w), "re-parenting thr_person failed");
      expect(seatThreads(w)).toEqual(["thr_old"]);
      expect(parentOf(w, "thr_mid")).toBe("thr_old");
      expect(parentOf(w, "thr_person")).toBe("thr_old");
      expect(verb(w, "stop")).not.toContain("thr_old");
    });

    it("keeps one thread when archiving the old thread fails: children back, replacement archived", () => {
      const w = withChildren();
      w.failBb = (args) => args[1] === "archive" && args[2] === "thr_old";
      refusedWith(rotate(w), "archiving thr_old failed");
      expect(seatThreads(w)).toEqual(["thr_old"]);
      expect(parentOf(w, "thr_mid")).toBe("thr_old");
      expect(parentOf(w, "thr_person")).toBe("thr_old");
    });

    it("folds a replacement a failed move could not archive into the old thread before the retry spawns", () => {
      const w = withChildren();
      // The old thread cannot be archived and thr_person cannot move back: the replacement stays,
      // holding thr_person, so archiving it would take thr_person with it.
      w.failBb = (args) =>
        (args[1] === "archive" && args[2] === "thr_old") ||
        (args[1] === "update" && args[2] === "thr_person" && args.includes("thr_old"));
      refusedWith(rotate(w), "archiving thr_old failed");
      const [, stray] = seatThreads(w);
      expect(seatThreads(w)).toEqual(["thr_old", stray]);
      expect(parentOf(w, "thr_person")).toBe(stray);

      // While thr_person still cannot move, the retry refuses before spawning a third thread.
      w.failBb = (args) =>
        args[1] === "update" && args[2] === "thr_person" && args.includes("thr_old");
      const spawnsBefore = verb(w, "spawn").length;
      refusedWith(rotate(w), `re-parenting thr_person off the stray thread ${stray}`);
      expect(verb(w, "spawn")).toHaveLength(spawnsBefore);
      expect(seatThreads(w)).toEqual(["thr_old", stray]);

      // Once bb recovers, the retry folds the stray into thr_old and then moves: one thread left.
      healthy(w);
      const out = rotate(w);
      const [only] = seatThreads(w);
      expect(seatThreads(w)).toHaveLength(1);
      expect(only).not.toBe("thr_old");
      expect(out).toMatchObject({ ref: only });
      expect(parentOf(w, "thr_mid")).toBe(only);
      expect(parentOf(w, "thr_person")).toBe(only);
      expect(w.threads.map((t) => t.id)).toContain("thr_grandkid");
    });

    it("never spawns past or archives an unheld same-titled thread a predecessor in the shared home could own", () => {
      const w = withChildren();
      // A closed lead with the same binding shares roots/home, so the title does not name the seat.
      const predecessor: FakeReadSeat = {
        ...activeSeat("s-000001"),
        role: "lead",
        binding: { kind: "all" },
        phase: "closed",
      };
      w.failBb = (args) => args[1] === "archive";
      refusedWith(rotate(w, [predecessor]), "archiving thr_old failed");
      const [, stray] = seatThreads(w);
      expect(seatThreads(w)).toEqual(["thr_old", stray]);

      for (const retry of [w.failBb, () => false]) {
        w.failBb = retry;
        const before = w.bbCalls.length;
        refusedWith(rotate(w, [predecessor]), "may belong to another seat");
        const calls = w.bbCalls.slice(before).map((c) => `${c.args?.[0]} ${c.args?.[1]}`);
        expect(calls).not.toContain("thread spawn");
        expect(calls).not.toContain("thread archive");
        expect(seatThreads(w)).toEqual(["thr_old", stray]);
      }
    });

    it("still moves a shared-home seat with a predecessor when no unheld same-titled thread exists", () => {
      const w = withChildren();
      const predecessor: FakeReadSeat = {
        ...activeSeat("s-000001"),
        role: "lead",
        binding: { kind: "all" },
        phase: "closed",
      };
      const out = rotate(w, [predecessor]);
      const [only] = seatThreads(w);
      expect(seatThreads(w)).toHaveLength(1);
      expect(out).toMatchObject({ ref: only });
    });

    it("folds a replacement whose archive failed into the old thread before the retry spawns", () => {
      const w = withChildren();
      w.failBb = (args) => args[1] === "archive";
      refusedWith(rotate(w), "archiving thr_old failed");
      expect(seatThreads(w)).toHaveLength(2);

      healthy(w);
      const out = rotate(w);
      const [only] = seatThreads(w);
      expect(seatThreads(w)).toHaveLength(1);
      expect(out).toMatchObject({ ref: only });
      expect(parentOf(w, "thr_person")).toBe(only);
    });
  });

  it("T7 never adopts a thread of another seat with the same title", () => {
    const w = createWorld();
    const predecessorDir = join(w.roots.workspaces, "s-000006", "app");
    w.threads.push({
      id: "thr_predecessor",
      title: BUILDER_TITLE,
      status: "idle",
      createdAt: NOW_MS - MIN,
      environmentPath: predecessorDir,
    });
    const closedBuilder: FakeReadSeat = {
      ...activeSeat("s-000006", { thread: "thr_predecessor" }),
      phase: "closed",
    };

    const woke = bbRunner.wake(
      { debts: [], continuing: false, seat: builder, prompt: "build", options: { project: "p1" } },
      w.powers({
        cases: [outcome],
        rules: rulesFor(w.remote),
        seats: [closedBuilder, activeSeat("s-000007")],
      }),
    );

    expect(woke.ref).toBe("thread-2");
    expect(w.bbCalls.filter((c) => c.args?.[1] === "tell")).toEqual([]);

    const chief = {
      installation: "acme",
      seat: "s-000009",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    const chiefSeat = (id: string, phase: "active" | "closed"): FakeReadSeat => ({
      ...activeSeat(id),
      role: "chief-of-staff",
      binding: { kind: "all" },
      phase,
    });
    const wakeChief = (seats: readonly FakeReadSeat[]): string => {
      w.threads.length = 0;
      w.bbCalls.length = 0;
      w.threads.push({
        id: "thr_orphan",
        title: "acme · chief-of-staff",
        status: "idle",
        createdAt: NOW_MS - MIN,
        environmentPath: w.roots.home,
      });
      return bbRunner.wake(
        { debts: [], continuing: false, seat: chief, prompt: "status", options: { project: "p1" } },
        w.powers({ seats }),
      ).ref;
    };

    expect(wakeChief([chiefSeat("s-000009", "active")])).toBe("thr_orphan");
    expect(wakeChief([chiefSeat("s-000001", "closed"), chiefSeat("s-000009", "active")])).toBe(
      "thread-2",
    );
  });

  it("T9 a shared-home seat with a closed predecessor spawns again, and another seat's spawn never archives its orphan", () => {
    const w = createWorld();
    const chief = {
      installation: "acme",
      seat: "s-000009",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    const chiefSeat = (
      id: string,
      phase: "active" | "closed",
      holder?: Readonly<Record<string, string>>,
    ): FakeReadSeat => ({
      ...activeSeat(id, holder),
      role: "chief-of-staff",
      binding: { kind: "all" },
      phase,
    });
    const predecessor = chiefSeat("s-000001", "closed");
    const wakeChief = (): string =>
      bbRunner.wake(
        { debts: [], continuing: false, seat: chief, prompt: "status", options: { project: "p1" } },
        w.powers({ seats: [predecessor, chiefSeat("s-000009", "active")] }),
      ).ref;
    w.spawnThrows = true;
    expect(wakeChief).toThrow("timed out");
    w.spawnThrows = false;

    expect(wakeChief()).toBe("thread-2");
    expect(w.threads.map((t) => [t.id, t.environmentPath])).toEqual([
      ["thread-1", w.roots.home],
      ["thread-2", w.roots.home],
    ]);

    w.threads.splice(
      0,
      w.threads.length,
      ...w.threads.map((t) => ({ ...t, status: "idle" as const, createdAt: OLD })),
    );
    w.bbCalls.length = 0;
    bbRunner.wake(
      { debts: [], continuing: false, seat: builder, prompt: "build", options: { project: "p1" } },
      w.powers({
        cases: [outcome],
        rules: rulesFor(w.remote),
        seats: [
          predecessor,
          chiefSeat("s-000009", "active", { thread: "thread-2" }),
          activeSeat("s-000007"),
        ],
      }),
    );

    expect(w.bbCalls.filter((c) => c.args?.[1] === "archive")).toEqual([]);
  });

  it("T8 prepares only the repo that lacks the seat's worktree and keeps the detached one", () => {
    const w = createWorld();
    const oneRepo = rulesFor(w.remote);
    const twoRepos = {
      projects: {
        shop: {
          repos: [
            { id: "app", remote: w.remote, defaultBranch: "main" },
            { id: "api", remote: w.remote, defaultBranch: "main" },
          ],
        },
      },
    };
    const wake = (rules: unknown): string => {
      w.threads.length = 0;
      return bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: builder,
          prompt: "build",
          options: { project: "p1" },
        },
        w.powers({ cases: [outcome], rules, seats: [activeSeat("s-000007")] }),
      ).ref;
    };
    const appDir = join(w.roots.workspaces, "s-000007", "app");

    wake(oneRepo);
    git(appDir, "commit", "-q", "--allow-empty", "-m", "seat work");
    const head = git(appDir, "rev-parse", "HEAD");
    git(appDir, "checkout", "-q", "--detach", head);

    wake(twoRepos);

    expect(git(appDir, "rev-parse", "HEAD")).toBe(head);
    expect(
      git(join(w.roots.workspaces, "s-000007", "api"), "rev-parse", "--abbrev-ref", "HEAD"),
    ).toBe("seat/acme/s-000007");
    expect(worktreeAdds(w)).toBe(2);
    const spawns = w.bbCalls.filter((c) => c.args?.[1] === "spawn");
    expect(spawns.at(-1)?.args).toContain(join(w.roots.workspaces, "s-000007"));
  });
});
