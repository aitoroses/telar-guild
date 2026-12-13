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
import { bbRunner } from "../index.ts";

// Proof for guild outcome c-000630, "one thread per seat", written from its doneWhen,
// invariants and outOfScope before any build. It drives the bb runner's public wake and end
// against a stateful fake bb (projects and threads it created) and asserts only what bb and
// the host observe: the bb commands run, the report returned, and what is left in the fake bb.
// Numbers (1) to (6) are the items of the order's doneWhen; (1) to (3) proved routed wake,
// which the bb runner no longer has.

const NOW = "2026-12-06T12:00:00.000Z";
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

const SEAT_ROW: FakeReadSeat = {
  id: SEAT.seat,
  role: SEAT.role,
  phase: "active",
  binding: { kind: "all" },
  eligibleFor: [],
  labels: {},
};

function fakeBb(o: {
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
        status: "idle",
        parentThreadId: null,
        archivedAt: threads.get(id)?.archived ? NOW : null,
        deletedAt: null,
        createdAt: Date.parse("2026-12-06T08:00:00.000Z"),
        updatedAt: Date.parse("2026-12-06T10:30:00.000Z"),
        runtime: { displayStatus: "idle" },
      },
    });
  const powers: WorldPowers = {
    roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
    read: fakeRead({
      ...(o.rows !== undefined ? { rows: o.rows } : {}),
      seats: [SEAT_ROW],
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
    readonly fresh?: boolean;
    readonly debts?: readonly RunnerDebt[];
  } = {},
) =>
  bbRunner.wake(
    {
      seat: SEAT,
      prompt: "you have work",
      ...(o.fresh === true ? {} : { ref: OLD }),
      continuing: false,
      options: {},
      // telar 2.0.0 always sends the seat's open debts; a test that sets none gets [].
      debts: o.debts ?? [],
    },
    f.powers,
  );

const verbs = (calls: readonly WorldProcessRequest[], verb: string) =>
  calls.filter((c) => c.args?.[0] === "thread" && c.args[1] === verb);

const mentionsSection = (calls: readonly WorldProcessRequest[]) =>
  calls.some((c) => c.args?.includes("section") === true || c.args?.includes("--section") === true);

const end = (f: FakeBb, ref: string, options: Record<string, unknown> = {}) =>
  bbRunner.end({ seat: SEAT, ref, options }, f.powers);

const named = (text: string) => {
  expect(text).toContain("Check never fails on the unmodified build");
  expect(text).toContain("Add a rotated-thread first prompt that omits the finding");
  expect(text).toContain("Archived thread is reused");
  expect(text).toContain("The old thread must be archived after rotation");
};

describe("guild outcome c-000630 proof: one thread per seat", () => {
  describe("(4) no runner sections, one bb project per installation", () => {
    it("runs no section command on spawn, and a section option is refused", () => {
      const fresh = fakeBb({});
      wake(fresh, { fresh: true });
      expect(verbs(fresh.calls, "spawn").length).toBeGreaterThan(0);
      expect(mentionsSection(fresh.calls)).toBe(false);
      const out = bbRunner.options?.["~standard"].validate({ section: "Home" });
      expect(out && "issues" in out && out.issues !== undefined).toBe(true);
    });

    it("spawns into the one project that bb project create returned", () => {
      const fresh = fakeBb({});
      wake(fresh, { fresh: true });
      expect(flag(verbs(fresh.calls, "spawn")[0]?.args, "--project")).toBe("proj_auto");
    });
  });

  describe("(5) the creator of a scratch installation deletes its bb project and threads", () => {
    it("counts 0 bb projects and 0 bb threads after a scratch run is retired", () => {
      const f = fakeBb({});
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
      const f = fakeBb({});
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
      const f = fakeBb({});
      end(f, OLD, { project: "proj_auto" });
      expect(f.projects.has("proj_auto")).toBe(true);
      expect(f.calls.some((c) => c.args?.[0] === "project" && c.args[1] === "delete")).toBe(false);
    });
  });

  describe("(6) the first prompt of a new context names every pending finding", () => {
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

    it("names every pending finding in the first prompt of a fresh thread", () => {
      const f = fakeBb({ rows: ROWS });
      wake(f, { fresh: true, debts: DEBTS });
      expect(verbs(f.calls, "spawn")).toHaveLength(1);
      named(f.prompts.at(-1) ?? "");
    });

    it("adds no findings section when no finding is pending", () => {
      const f = fakeBb({ rows: { "pending-findings": [] } });
      wake(f, { fresh: true, debts: DEBTS });
      expect(f.prompts.at(-1) ?? "").not.toContain("Check never fails");
    });
  });
});
