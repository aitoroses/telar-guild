import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { bbRunner } from "../index.ts";

// Idle never compacts or moves an unrouted seat, the deleted idle options stay refused, and a poll
// never stops a held seat's thread for being idle. Compaction itself is proved by
// bb-one-thread-proof.test.ts.

const NOW = "2026-12-06T12:00:00.000Z";
const OLD = "thread-old";

const at = (exitCode: number, stdout: string): WorldProcessResult => ({
  exitCode,
  stdout,
  stderr: "",
  startedAt: NOW,
  endedAt: NOW,
});

const showJson = (status: string): string =>
  JSON.stringify({
    thread: {
      id: OLD,
      projectId: "proj_1",
      environmentId: "env_1",
      providerId: "acp-claude-1",
      title: "acme · chief-of-staff",
      status,
      parentThreadId: null,
      archivedAt: null,
      deletedAt: null,
      createdAt: Date.parse("2026-12-06T08:00:00.000Z"),
      updatedAt: Date.parse("2026-12-06T10:30:00.000Z"),
      runtime: { displayStatus: status },
    },
  });

// The seat's last turn ended at `endedAt`; NOW is when the wake runs.
const turns = (endedAt: string): string =>
  JSON.stringify([
    { id: "t-1", startedAt: "2026-12-06T08:00:00.000Z", endedAt, hasFixedUsd: false },
  ]);

const cosSeat = (holder: Readonly<Record<string, string>>): FakeReadSeat => ({
  id: "s-cos",
  role: "chief-of-staff",
  phase: "active",
  binding: { kind: "all" },
  eligibleFor: [],
  labels: {},
  holder,
});

interface Fake {
  readonly calls: WorldProcessRequest[];
  readonly powers: WorldPowers;
}

function fake(o: {
  readonly holder: Readonly<Record<string, string>>;
  readonly showStatus: string;
}): Fake {
  const calls: WorldProcessRequest[] = [];
  const powers: WorldPowers = {
    roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
    read: fakeRead({ seats: [cosSeat(o.holder)] }),
    files: fakeFiles(),
    network() {
      throw new Error("the bb runner makes no network call");
    },
    process(req) {
      calls.push(req);
      const [g, s] = req.args ?? [];
      if (g === "thread" && s === "show") return at(0, showJson(o.showStatus));
      if (g === "thread" && (s === "list" || s === "log")) return at(0, "[]");
      return at(0, '{"ok":true}');
    },
  };
  return { calls, powers };
}

const wakeSeat = {
  installation: "acme",
  seat: "s-cos",
  role: "chief-of-staff",
  binding: { kind: "all" } as const,
};

function wake(f: Fake, continuing: boolean) {
  return bbRunner.wake(
    {
      seat: wakeSeat,
      prompt: "you have work",
      ref: OLD,
      options: { project: "p1" },
      continuing,
      debts: [],
    },
    f.powers,
  );
}

const verbs = (calls: readonly WorldProcessRequest[], verb: string) =>
  calls.filter((c) => c.args?.[0] === "thread" && c.args[1] === verb);

const stoppedOrArchivedOld = (calls: readonly WorldProcessRequest[]) =>
  calls.some(
    (c) =>
      c.args?.[0] === "thread" &&
      (c.args[1] === "stop" || c.args[1] === "archive") &&
      c.args.includes(OLD),
  );

describe("guild/runner/bb idle: unrouted seats, deleted options, no idle stop", () => {
  it("never compacts or moves an unrouted seat on idle", () => {
    const f = fake({
      holder: {
        runner: "bb",
        thread: OLD,
        pollThread: OLD,
        pollRecentTurns: turns("2026-12-06T06:00:00.000Z"),
      },
      showStatus: "idle",
    });
    const report = wake(f, false);
    expect(report.ref).toBe(OLD);
    expect(verbs(f.calls, "spawn")).toEqual([]);
    expect(stoppedOrArchivedOld(f.calls)).toBe(false);
    const tells = verbs(f.calls, "tell");
    expect(tells.map((c) => c.args?.[2])).toEqual([OLD]);
    expect(tells[0]?.args).not.toContain("--compact-first");
  });

  it("refuses the deleted count-rotation and idle-park options", () => {
    const validate = bbRunner.options?.["~standard"].validate;
    expect(validate).toBeDefined();
    for (const deleted of [
      { parkIdleAfterMs: 900_000 },
      { rotateAfterTurns: 1 },
      { rotateAfterUsd: 2.5 },
      { rotateAfterCacheRead: 2_000_000 },
    ]) {
      const out = validate?.(deleted);
      expect(out && "issues" in out && out.issues !== undefined, JSON.stringify(deleted)).toBe(
        true,
      );
    }
  });

  it("never stops a held seat's thread for being idle, polled hours after its last turn", () => {
    const f = fake({
      holder: {
        runner: "bb",
        thread: OLD,
        pollThread: OLD,
        pollUpdatedAt: String(Date.parse("2026-12-06T10:30:00.000Z")),
        pollRecentTurns: turns("2026-12-06T10:30:00.000Z"),
      },
      showStatus: "idle",
    });
    const report = bbRunner.poll({ ref: OLD, options: {} }, f.powers);
    expect(report.ref).toBe(OLD);
    expect(report.state).toBe("idle");
    expect(verbs(f.calls, "stop")).toEqual([]);
  });
});
