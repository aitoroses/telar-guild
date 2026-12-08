import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type RunnerDebt,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { bbRunner, bbThreadTitle } from "../index.ts";

// Proof for guild outcome c-000630, "one thread per seat", written from its doneWhen,
// invariants and outOfScope before any build. It drives the bb runner's public wake and end
// against a stateful fake bb (projects and threads it created) and asserts only what bb and
// the host observe: the bb commands run, the report returned, and what is left in the fake bb.
// Numbers (1) to (6) are the items of the order's doneWhen.

const NOW = "2026-12-06T12:00:00.000Z";
const HOUR = 3_600_000;
const OLD = "thread-old";
const PROVIDER_1 = "acp-claude-1";
const PROVIDER_2 = "acp-claude-2";

const SEAT = {
  installation: "acme",
  seat: "s-cos",
  role: "chief-of-staff",
  binding: { kind: "all" } as const,
};

interface FakeThread {
  readonly id: string;
  readonly projectId: string;
  title: string;
  archived: boolean;
}

interface FakeBb {
  readonly calls: WorldProcessRequest[];
  readonly projects: Set<string>;
  readonly threads: Map<string, FakeThread>;
  readonly prompts: string[];
  readonly powers: WorldPowers;
}

const ok = (stdout: string): WorldProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  startedAt: NOW,
  endedAt: NOW,
});

const flag = (args: readonly string[] | undefined, name: string): string | undefined => {
  const i = args?.indexOf(name) ?? -1;
  return i >= 0 ? args?.[i + 1] : undefined;
};

const turns = (endedAt: string): string =>
  JSON.stringify([
    { id: "t-1", startedAt: "2026-12-06T08:00:00.000Z", endedAt, hasFixedUsd: false },
  ]);

const holder = (o: {
  readonly endedAt: string;
  readonly account?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly rotations?: string;
}): Readonly<Record<string, string>> => ({
  runner: "bb",
  thread: OLD,
  account: o.account ?? "claude-1",
  routedAccount: o.account ?? "claude-1",
  routedPrefer: o.account ?? "claude-1",
  provider: o.account === "claude-2" ? PROVIDER_2 : PROVIDER_1,
  model: o.model ?? "(none)",
  routedModel: o.model ?? "(none)",
  effort: o.effort ?? "(none)",
  routedEffort: o.effort ?? "(none)",
  pollThread: OLD,
  pollUpdatedAt: String(Date.parse("2026-12-06T10:30:00.000Z")),
  pollRecentTurns: turns(o.endedAt),
  ...(o.rotations !== undefined ? { rotations: o.rotations } : {}),
});

const rulesFor = (prefer: Readonly<Record<string, string>>, cacheTtlMs?: number) => ({
  areas: ["web"],
  projects: {},
  accounts: [
    {
      id: "claude-1",
      provider: PROVIDER_1,
      cap: 0.9,
      enabled: true,
      ...(cacheTtlMs !== undefined ? { cacheTtlMs } : {}),
    },
    { id: "claude-2", provider: PROVIDER_2, cap: 0.9, enabled: true },
  ],
  routing: [{ match: { role: "chief-of-staff" }, prefer }],
});

const seatWith = (h: Readonly<Record<string, string>> | undefined): FakeReadSeat => ({
  id: SEAT.seat,
  role: SEAT.role,
  phase: "active",
  binding: { kind: "all" },
  eligibleFor: [],
  labels: {},
  ...(h !== undefined ? { holder: h } : {}),
});

function fakeBb(o: {
  readonly rules?: unknown;
  readonly holder?: Readonly<Record<string, string>>;
  readonly showStatus?: string;
  readonly rows?: Readonly<Record<string, readonly unknown[]>>;
  readonly extraThreads?: readonly FakeThread[];
}): FakeBb {
  const calls: WorldProcessRequest[] = [];
  const projects = new Set<string>(["proj_auto"]);
  const threads = new Map<string, FakeThread>();
  const prompts: string[] = [];
  threads.set(OLD, { id: OLD, projectId: "proj_auto", title: "", archived: false });
  for (const t of o.extraThreads ?? []) threads.set(t.id, { ...t });
  let n = 0;
  const showJson = (id: string): string =>
    JSON.stringify({
      thread: {
        id,
        projectId: "proj_auto",
        environmentId: "env_1",
        providerId: PROVIDER_1,
        title: threads.get(id)?.title ?? "",
        status: o.showStatus ?? "idle",
        parentThreadId: null,
        archivedAt: threads.get(id)?.archived ? NOW : null,
        deletedAt: null,
        createdAt: Date.parse("2026-12-06T08:00:00.000Z"),
        updatedAt: Date.parse("2026-12-06T10:30:00.000Z"),
        runtime: { displayStatus: o.showStatus ?? "idle" },
      },
    });
  const powers: WorldPowers = {
    roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
    read: fakeRead({
      ...(o.rules !== undefined ? { rules: o.rules } : {}),
      ...(o.rows !== undefined ? { rows: o.rows } : {}),
      seats: [seatWith(o.holder)],
    }),
    files: fakeFiles(),
    network() {
      throw new Error("the bb runner makes no network call");
    },
    process(req) {
      calls.push(req);
      if (req.stdin !== undefined) prompts.push(req.stdin);
      const [g, s, id] = req.args ?? [];
      if (g === "provider" && s === "list") {
        return ok(
          JSON.stringify([
            { id: PROVIDER_1, available: true },
            { id: PROVIDER_2, available: true },
          ]),
        );
      }
      if (g === "project" && s === "create") {
        projects.add("proj_auto");
        return ok('{"id":"proj_auto"}');
      }
      if (g === "project" && s === "delete") {
        projects.delete(id ?? "");
        for (const [tid, t] of threads) if (t.projectId === id) threads.delete(tid);
        return ok('{"ok":true}');
      }
      if (g === "thread" && s === "spawn") {
        n += 1;
        const tid = `thread-new-${n}`;
        threads.set(tid, {
          id: tid,
          projectId: flag(req.args, "--project") ?? "proj_auto",
          title: flag(req.args, "--title") ?? "",
          archived: false,
        });
        return ok(JSON.stringify({ id: tid }));
      }
      if (g === "thread" && s === "archive" && id !== undefined) {
        const t = threads.get(id);
        if (t !== undefined) t.archived = true;
        return ok('{"ok":true}');
      }
      if (g === "thread" && s === "show") return ok(showJson(id ?? OLD));
      if (g === "thread" && s === "list") {
        const project = flag(req.args, "--project");
        const hidden = req.args?.includes("--include-hidden") === true;
        const rows = [...threads.values()]
          .filter((t) => project === undefined || t.projectId === project)
          .filter((t) => hidden || !t.archived)
          .map((t) => ({
            id: t.id,
            projectId: t.projectId,
            title: t.title,
            parentThreadId: null,
            archivedAt: t.archived ? NOW : null,
          }));
        return ok(JSON.stringify(rows));
      }
      if (g === "thread" && s === "log") return ok("[]");
      // The runner of today still ensures a section; answer it so a failure names the order.
      if (g === "thread" && s === "section") {
        return id === "create" ? ok('{"id":"sec-1"}') : ok("[]");
      }
      return ok('{"ok":true}');
    },
  };
  return { calls, projects, threads, prompts, powers };
}

const wake = (
  f: FakeBb,
  o: {
    readonly continuing?: boolean;
    readonly fresh?: boolean;
    readonly debts?: readonly RunnerDebt[];
  } = {},
) =>
  bbRunner.wake(
    {
      seat: SEAT,
      prompt: "you have work",
      ...(o.fresh === true ? {} : { ref: OLD }),
      continuing: o.continuing ?? false,
      options: {},
      // telar 2.0.0 always sends the seat's open debts; a test that sets none gets [].
      debts: o.debts ?? [],
    },
    f.powers,
  );

const verbs = (calls: readonly WorldProcessRequest[], verb: string) =>
  calls.filter((c) => c.args?.[0] === "thread" && c.args[1] === verb);

const stoppedOrArchived = (calls: readonly WorldProcessRequest[], id: string) =>
  calls.some(
    (c) =>
      c.args?.[0] === "thread" &&
      (c.args[1] === "stop" || c.args[1] === "archive") &&
      c.args.includes(id),
  );

const mentionsSection = (calls: readonly WorldProcessRequest[]) =>
  calls.some((c) => c.args?.includes("section") === true || c.args?.includes("--section") === true);

const end = (f: FakeBb, ref: string, options: Record<string, unknown> = {}) =>
  bbRunner.end({ seat: SEAT, ref, options }, f.powers);

const SEAT_TITLE = (f: FakeBb) => bbThreadTitle(SEAT, f.powers.read);

const named = (text: string) => {
  expect(text).toContain("Check never fails on the unmodified build");
  expect(text).toContain("Add a rotated-thread first prompt that omits the finding");
  expect(text).toContain("Archived thread is reused");
  expect(text).toContain("The old thread must be archived after rotation");
};

describe("guild outcome c-000630 proof: one thread per seat", () => {
  describe("(1) idle past cacheTtlMs compacts the same thread", () => {
    it("tells --compact-first on the same ref: no spawn, no stop, no archive", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-1" }, HOUR),
        holder: holder({ endedAt: "2026-12-06T10:30:00.000Z" }),
      });
      const report = wake(f);
      expect(report.ref).toBe(OLD);
      expect(verbs(f.calls, "spawn")).toEqual([]);
      expect(stoppedOrArchived(f.calls, OLD)).toBe(false);
      const tells = verbs(f.calls, "tell");
      expect(tells.map((c) => c.args?.[2])).toEqual([OLD]);
      expect(tells[0]?.args).toContain("--compact-first");
      expect(report.holder?.["thread"]).toBe(OLD);
    });

    it("does not compact when the last turn ended inside cacheTtlMs", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-1" }, HOUR),
        holder: holder({ endedAt: "2026-12-06T11:30:00.000Z" }),
      });
      wake(f);
      expect(verbs(f.calls, "tell")[0]?.args).not.toContain("--compact-first");
      expect(verbs(f.calls, "spawn")).toEqual([]);
    });

    it("never compacts a continuing wake, a working thread, or a seat on an account without cacheTtlMs", () => {
      const idle = holder({ endedAt: "2026-12-06T06:00:00.000Z" });
      const continuing = fakeBb({ rules: rulesFor({ account: "claude-1" }, HOUR), holder: idle });
      wake(continuing, { continuing: true });
      const working = fakeBb({
        rules: rulesFor({ account: "claude-1" }, HOUR),
        holder: idle,
        showStatus: "active",
      });
      wake(working);
      const noTtl = fakeBb({ rules: rulesFor({ account: "claude-1" }), holder: idle });
      wake(noTtl);
      for (const f of [continuing, working, noTtl]) {
        expect(f.calls.flatMap((c) => c.args ?? [])).not.toContain("--compact-first");
        expect(verbs(f.calls, "spawn")).toEqual([]);
        expect(stoppedOrArchived(f.calls, OLD)).toBe(false);
      }
    });
  });

  describe("(2) a model or effort change updates the thread in place", () => {
    it("updates the model and effort on the same ref: no spawn, no archive", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-1", model: "sonnet", effort: "medium" }),
        holder: holder({
          endedAt: "2026-12-06T11:59:00.000Z",
          model: "opus",
          effort: "high",
        }),
      });
      const report = wake(f);
      expect(report.ref).toBe(OLD);
      const updates = verbs(f.calls, "update");
      expect(updates).toHaveLength(1);
      expect(updates[0]?.args?.[2]).toBe(OLD);
      expect(flag(updates[0]?.args, "--model")).toBe("sonnet");
      expect(flag(updates[0]?.args, "--reasoning-level")).toBe("medium");
      expect(verbs(f.calls, "spawn")).toEqual([]);
      expect(stoppedOrArchived(f.calls, OLD)).toBe(false);
    });

    it("keeps the thread when the route's model and effort override is removed", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-1" }),
        holder: holder({
          endedAt: "2026-12-06T11:59:00.000Z",
          model: "opus",
          effort: "high",
        }),
      });
      const report = wake(f);
      expect(report.ref).toBe(OLD);
      expect(verbs(f.calls, "spawn")).toEqual([]);
      expect(stoppedOrArchived(f.calls, OLD)).toBe(false);
      expect(verbs(f.calls, "tell").map((c) => c.args?.[2])).toEqual([OLD]);
    });
  });

  describe("(3) an account change keeps the title and archives the old thread", () => {
    it("spawns one new thread titled exactly bbThreadTitle, archives the old one, counts rotations", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-2" }),
        holder: holder({ endedAt: "2026-12-06T11:59:00.000Z" }),
      });
      const title = SEAT_TITLE(f);
      const old = f.threads.get(OLD);
      if (old !== undefined) old.title = title;
      const report = wake(f);
      const spawns = verbs(f.calls, "spawn");
      expect(spawns).toHaveLength(1);
      expect(flag(spawns[0]?.args, "--title")).toBe(title);
      expect(title).not.toMatch(/ · r\d+$/);
      expect(report.ref).not.toBe(OLD);
      expect(f.threads.get(OLD)?.archived).toBe(true);
      const unarchivedWithTitle = [...f.threads.values()].filter(
        (t) => !t.archived && t.title === title,
      );
      expect(unarchivedWithTitle.map((t) => t.id)).toEqual([report.ref]);
      expect(report.holder?.["rotations"]).toBe("1");
      expect(report.holder).not.toHaveProperty("rotationCount");
    });

    it("keeps the exact title on the next account change and counts rotations up", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-2" }),
        holder: holder({ endedAt: "2026-12-06T11:59:00.000Z", rotations: "4" }),
      });
      const report = wake(f);
      expect(flag(verbs(f.calls, "spawn")[0]?.args, "--title")).toBe(SEAT_TITLE(f));
      expect(report.holder?.["rotations"]).toBe("5");
    });
  });

  describe("(4) no runner sections, one bb project per installation", () => {
    it("runs no section command on spawn or rotation, and a section option is refused", () => {
      const fresh = fakeBb({ rules: rulesFor({ account: "claude-1" }) });
      wake(fresh, { fresh: true });
      const rotated = fakeBb({
        rules: rulesFor({ account: "claude-2" }),
        holder: holder({ endedAt: "2026-12-06T11:59:00.000Z" }),
      });
      wake(rotated);
      for (const f of [fresh, rotated]) {
        expect(verbs(f.calls, "spawn").length).toBeGreaterThan(0);
        expect(mentionsSection(f.calls)).toBe(false);
      }
      const out = bbRunner.options?.["~standard"].validate({ section: "Home" });
      expect(out && "issues" in out && out.issues !== undefined).toBe(true);
    });

    it("spawns and rotates into the one project that bb project create returned", () => {
      const fresh = fakeBb({ rules: rulesFor({ account: "claude-1" }) });
      wake(fresh, { fresh: true });
      const rotated = fakeBb({
        rules: rulesFor({ account: "claude-2" }),
        holder: holder({ endedAt: "2026-12-06T11:59:00.000Z" }),
      });
      wake(rotated);
      for (const f of [fresh, rotated]) {
        expect(flag(verbs(f.calls, "spawn")[0]?.args, "--project")).toBe("proj_auto");
      }
    });
  });

  describe("(5) the creator of a scratch installation deletes its bb project and threads", () => {
    it("counts 0 bb projects and 0 bb threads after a scratch run is retired", () => {
      const f = fakeBb({ rules: rulesFor({ account: "claude-1" }) });
      f.threads.clear();
      f.projects.clear();
      const report = wake(f, { fresh: true });
      expect(f.projects.size).toBe(1);
      expect(f.threads.size).toBeGreaterThan(0);
      end(f, report.ref);
      expect(f.projects.size).toBe(0);
      expect(f.threads.size).toBe(0);
    });

    it("keeps the project while it still holds an unarchived thread", () => {
      const f = fakeBb({ rules: rulesFor({ account: "claude-1" }) });
      f.threads.set("thread-user", {
        id: "thread-user",
        projectId: "proj_auto",
        title: "the User's own thread",
        archived: false,
      });
      end(f, OLD);
      expect(f.projects.has("proj_auto")).toBe(true);
      expect(f.threads.has("thread-user")).toBe(true);
      expect(f.calls.some((c) => c.args?.[0] === "project" && c.args[1] === "delete")).toBe(false);
    });

    it("never deletes a project the team set in options.project", () => {
      const f = fakeBb({ rules: rulesFor({ account: "claude-1" }) });
      end(f, OLD, { project: "proj_auto" });
      expect(f.projects.has("proj_auto")).toBe(true);
      expect(f.calls.some((c) => c.args?.[0] === "project" && c.args[1] === "delete")).toBe(false);
    });
  });

  describe("(6) the first prompt of a new or compacted context names every pending finding", () => {
    const DEBTS: readonly RunnerDebt[] = [
      { case: "c-000577", role: "verifier", shape: "proof-written" },
    ];
    const ROWS = {
      "pending-findings": [
        {
          case: "c-000577",
          field: "proofFindings",
          title: "Check never fails on the unmodified build",
          detail: "Add a rotated-thread first prompt that omits the finding",
        },
        {
          case: "c-000577",
          field: "findings",
          title: "Archived thread is reused",
          detail: "The old thread must be archived after rotation",
        },
      ],
    };

    it("names every pending finding in the compaction prompt", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-1" }, HOUR),
        holder: holder({ endedAt: "2026-12-06T10:30:00.000Z" }),
        rows: ROWS,
      });
      wake(f, { debts: DEBTS });
      expect(verbs(f.calls, "tell")[0]?.args).toContain("--compact-first");
      named(f.prompts.at(-1) ?? "");
    });

    it("names every pending finding in the first prompt of a rotated thread", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-2" }),
        holder: holder({ endedAt: "2026-12-06T11:59:00.000Z" }),
        rows: ROWS,
      });
      wake(f, { debts: DEBTS });
      expect(verbs(f.calls, "spawn")).toHaveLength(1);
      named(f.prompts.at(-1) ?? "");
    });

    it("names every pending finding in the first prompt of a fresh thread", () => {
      const f = fakeBb({ rules: rulesFor({ account: "claude-1" }), rows: ROWS });
      wake(f, { fresh: true, debts: DEBTS });
      expect(verbs(f.calls, "spawn")).toHaveLength(1);
      named(f.prompts.at(-1) ?? "");
    });

    it("adds no findings section when no finding is pending", () => {
      const f = fakeBb({
        rules: rulesFor({ account: "claude-1" }, HOUR),
        holder: holder({ endedAt: "2026-12-06T10:30:00.000Z" }),
        rows: { "pending-findings": [] },
      });
      wake(f, { debts: DEBTS });
      expect(f.prompts.at(-1) ?? "").not.toContain("Check never fails");
    });
  });
});
