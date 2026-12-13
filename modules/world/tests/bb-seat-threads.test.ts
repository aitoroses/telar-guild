import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type FakeReadSeat, type RunnerSeatRef, type WorldProcessRequest } from "telar/spec";
import { gitWorkspace } from "telar/std";
import { bbThreadTitle, existingSeatEnvironment, settleSeatThreads } from "../index.ts";
import {
  activeSeat,
  builder,
  createWorld,
  MIN,
  NOW_MS,
  ok,
  outcome,
  removeWorlds,
  rulesFor,
  type World,
} from "./seat-world.ts";

afterEach(removeWorlds);

const BUILDER_TITLE = "builder · shop · c-000010: Add checkout retry";
const OLD: number = NOW_MS - 20 * MIN;

interface FakeThread {
  readonly id: string;
  readonly title: string;
  readonly status: "active" | "idle";
  readonly createdAt: number;
  readonly environmentPath?: string;
  readonly parentThreadId?: string | number;
  readonly lifecycleOwnerThreadId?: string;
}

type Read = Parameters<World["powers"]>[0];

/** The seat world with a fake bb host: its threads, every bb call, and the calls that fail. */
interface BbWorld extends World {
  readonly threads: FakeThread[];
  readonly bbCalls: WorldProcessRequest[];
  showStatus: "active" | "idle";
  /** A bb call this returns true for exits 1. */
  failBb: (args: readonly string[]) => boolean;
}

function createBbWorld(): BbWorld {
  const base = createWorld();
  const w: BbWorld = {
    ...base,
    threads: [],
    bbCalls: [],
    showStatus: "idle",
    failBb: () => false,
    powers: (read) => {
      const powers = base.powers(read);
      return {
        ...powers,
        process: (req) => (req.executable === "bb" ? bb(req) : powers.process(req)),
      };
    },
  };
  const bb = (req: WorldProcessRequest) => {
    w.bbCalls.push(req);
    const args = req.args ?? [];
    if (w.failBb(args)) return { ...ok(""), exitCode: 1, stderr: "bb failed" };
    const [group, sub, id] = args;
    if (group === "thread" && sub === "spawn") {
      const flag = (f: string): string | undefined => args[args.indexOf(f) + 1];
      const environmentPath = flag("--environment");
      let n = w.threads.length + 1;
      while (w.threads.some((t) => t.id === `thread-${n}`)) n += 1;
      const thread: FakeThread = {
        id: `thread-${n}`,
        title: flag("--title") ?? "",
        status: "active",
        createdAt: NOW_MS - MIN,
        ...(environmentPath !== undefined ? { environmentPath } : {}),
      };
      w.threads.push(thread);
      return ok(JSON.stringify({ id: thread.id }));
    }
    if (group === "thread" && sub === "list") {
      return ok(
        JSON.stringify(
          w.threads.map((t) => ({ projectId: "p1", ...t, archivedAt: null, deletedAt: null })),
        ),
      );
    }
    if (group === "thread" && sub === "show") {
      return ok(JSON.stringify({ thread: { id, status: w.showStatus, archivedAt: null } }));
    }
    // bb's own effects: a re-parent moves the thread, an archive takes its descendants with it.
    if (group === "thread" && sub === "update" && args.includes("--parent-thread")) {
      const parentThreadId = args[args.indexOf("--parent-thread") + 1];
      const at = w.threads.findIndex((t) => t.id === id);
      const found = w.threads[at];
      if (found !== undefined && parentThreadId !== undefined) {
        w.threads[at] = { ...found, parentThreadId };
      }
    }
    if (group === "thread" && sub === "archive") {
      const gone = new Set([id]);
      for (let grew = true; grew;) {
        grew = false;
        for (const t of w.threads) {
          const owner = [t.parentThreadId, t.lifecycleOwnerThreadId];
          if (!gone.has(t.id) && owner.some((o) => typeof o === "string" && gone.has(o))) {
            gone.add(t.id);
            grew = true;
          }
        }
      }
      w.threads.splice(0, w.threads.length, ...w.threads.filter((t) => !gone.has(t.id)));
    }
    return ok("{}");
  };
  return w;
}

/** The thread this seat adopts from its listing, archiving its own idle childless duplicates. */
const settle = (w: BbWorld, read: Read, seat: RunnerSeatRef = builder): string | undefined => {
  const powers = w.powers(read);
  return settleSeatThreads({
    seat,
    title: bbThreadTitle(seat, powers.read),
    project: "p1",
    environment: existingSeatEnvironment(seat, powers),
    options: {},
    powers,
  });
};

const leftoverThread = (id: string, parentThreadId?: string, lifecycleOwnerThreadId?: string) => ({
  id,
  title: `reviewer · shop · ${id}`,
  status: "idle" as const,
  createdAt: OLD,
  ...(parentThreadId !== undefined ? { parentThreadId } : {}),
  ...(lifecycleOwnerThreadId !== undefined ? { lifecycleOwnerThreadId } : {}),
});

const verb = (w: BbWorld, v: string): unknown[] =>
  w.bbCalls.filter((c) => c.args?.[0] === "thread" && c.args[1] === v).map((c) => c.args?.[2]);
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

describe("guild/runner/bb one thread per seat", () => {
  it("T1 adopts the seat's own thread from a spawn within the grace window instead of spawning another", () => {
    const w = createBbWorld();
    w.threads.push({
      id: "thread-1",
      title: BUILDER_TITLE,
      status: "active",
      createdAt: NOW_MS - MIN,
      environmentPath: join(w.roots.workspaces, "s-000007", "app"),
    });

    const adopted = settle(w, {
      cases: [outcome],
      rules: rulesFor(w.remote),
      seats: [activeSeat("s-000007")],
    });

    expect(adopted).toBe("thread-1");
    expect(verb(w, "archive")).toEqual([]);
  });

  it("T2 never archives another seat's thread it cannot see, and archives only its own idle childless duplicates", () => {
    const w = createBbWorld();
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

    // The settling seat's view lists only itself: s-000003, which holds thr_other, is invisible.
    const adopted = settle(w, { cases: [outcome], rules, seats: [activeSeat("s-000007")] });

    expect(adopted).toBeUndefined();
    expect(verb(w, "archive")).toEqual(["thr_dup"]);
    expect(existsSync(otherDir)).toBe(true);
  });

  it("T10 a malformed thread relation in the listing archives nothing", () => {
    const w = createBbWorld();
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

    settle(w, { cases: [outcome], rules: rulesFor(w.remote), seats: [activeSeat("s-000007")] });

    expect(verb(w, "archive")).toEqual([]);
  });

  it("T7 never adopts a thread of another seat with the same title", () => {
    const w = createBbWorld();
    w.threads.push({
      id: "thr_predecessor",
      title: BUILDER_TITLE,
      status: "idle",
      createdAt: NOW_MS - MIN,
      environmentPath: join(w.roots.workspaces, "s-000006", "app"),
    });
    const closedBuilder: FakeReadSeat = {
      ...activeSeat("s-000006", { thread: "thr_predecessor" }),
      phase: "closed",
    };

    expect(
      settle(w, {
        cases: [outcome],
        rules: rulesFor(w.remote),
        seats: [closedBuilder, activeSeat("s-000007")],
      }),
    ).toBeUndefined();

    w.threads.splice(0, w.threads.length, {
      id: "thr_orphan",
      title: "acme · chief-of-staff",
      status: "idle",
      createdAt: NOW_MS - MIN,
      environmentPath: w.roots.home,
    });
    expect(settle(w, { seats: [chiefSeat("s-000009", "active")] }, chief)).toBe("thr_orphan");
    expect(
      settle(
        w,
        { seats: [chiefSeat("s-000001", "closed"), chiefSeat("s-000009", "active")] },
        chief,
      ),
    ).toBeUndefined();
    expect(verb(w, "archive")).toEqual([]);
  });

  it("T9 a shared-home seat with a closed predecessor adopts nothing, and no seat archives the orphan", () => {
    const w = createBbWorld();
    const predecessor = chiefSeat("s-000001", "closed");
    const chiefThread = (id: string, createdAt: number) => ({
      id,
      title: "acme · chief-of-staff",
      status: "idle" as const,
      createdAt,
      environmentPath: w.roots.home,
    });
    w.threads.push(chiefThread("thread-1", NOW_MS - MIN));

    expect(
      settle(w, { seats: [predecessor, chiefSeat("s-000009", "active")] }, chief),
    ).toBeUndefined();

    w.threads.splice(
      0,
      w.threads.length,
      chiefThread("thread-1", OLD),
      chiefThread("thread-2", OLD),
    );
    const seats = [
      predecessor,
      chiefSeat("s-000009", "active", { thread: "thread-2" }),
      activeSeat("s-000007"),
    ];
    settle(w, { seats }, chief);
    settle(w, { cases: [outcome], rules: rulesFor(w.remote), seats });

    expect(verb(w, "archive")).toEqual([]);
  });
});
