import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { FakeReadSeat, WorldProcessRequest } from "telar/spec";
import { gitWorkspace } from "telar/std";
import { bbRunner } from "../index.ts";
import {
  activeSeat,
  builder,
  BUILDER_TITLE,
  createWorld,
  git,
  MIN,
  NOW_MS,
  OLD,
  outcome,
  removeWorlds,
  rulesFor,
  worktreeAdds,
} from "./bb-seat-world.ts";

afterEach(removeWorlds);

const ops = (calls: readonly WorldProcessRequest[]): string[] =>
  calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`);
const leftoverThread = (id: string, parentThreadId?: string, lifecycleOwnerThreadId?: string) => ({
  id,
  title: `reviewer · shop · ${id}`,
  status: "idle" as const,
  createdAt: OLD,
  ...(parentThreadId !== undefined ? { parentThreadId } : {}),
  ...(lifecycleOwnerThreadId !== undefined ? { lifecycleOwnerThreadId } : {}),
});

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
      "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.\n\nbuild again",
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
