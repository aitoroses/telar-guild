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

// Proof for guild outcome 8 (c-000296), "one rotation rule (idle against cache TTL), no idle
// park, continuing wakes never rotate", written from its doneWhen, invariants and outOfScope
// before any build. It drives the bb runner's public wake and poll with a fake bb and asserts
// only what bb and the host observe: the bb commands run and the report returned.

const NOW = "2026-12-06T12:00:00.000Z";
const OLD = "thread-old";
const NEW = "thread-new";
const HOUR = 3_600_000;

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

const routedHolder = (endedAt: string): Readonly<Record<string, string>> => ({
  runner: "bb",
  thread: OLD,
  account: "claude-1",
  routedAccount: "claude-1",
  routedPrefer: "claude-1",
  provider: "acp-claude-1",
  model: "(none)",
  routedModel: "(none)",
  effort: "(none)",
  routedEffort: "(none)",
  pollThread: OLD,
  pollUpdatedAt: String(Date.parse("2026-12-06T10:30:00.000Z")),
  pollRecentTurns: turns(endedAt),
});

const cosSeat = (holder: Readonly<Record<string, string>>): FakeReadSeat => ({
  id: "s-cos",
  role: "chief-of-staff",
  phase: "active",
  binding: { kind: "all" },
  eligibleFor: [],
  labels: {},
  holder,
});

const rules = (cacheTtlMs: number | undefined) => ({
  areas: ["web"],
  projects: {},
  accounts: [
    {
      id: "claude-1",
      provider: "acp-claude-1",
      cap: 0.9,
      enabled: true,
      ...(cacheTtlMs !== undefined ? { cacheTtlMs } : {}),
    },
  ],
  routing: [{ match: { role: "chief-of-staff" }, prefer: { account: "claude-1" } }],
});

interface Fake {
  readonly calls: WorldProcessRequest[];
  readonly powers: WorldPowers;
}

function fake(o: {
  readonly rules?: unknown;
  readonly holder: Readonly<Record<string, string>>;
  readonly showStatus: string;
}): Fake {
  const calls: WorldProcessRequest[] = [];
  const powers: WorldPowers = {
    roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
    read: fakeRead({
      ...(o.rules !== undefined ? { rules: o.rules } : {}),
      seats: [cosSeat(o.holder)],
    }),
    files: fakeFiles(),
    network() {
      throw new Error("the bb runner makes no network call");
    },
    process(req) {
      calls.push(req);
      const [g, s] = req.args ?? [];
      if (g === "provider" && s === "list") {
        return at(0, JSON.stringify([{ id: "acp-claude-1", available: true }]));
      }
      if (g === "project" && s === "create") return at(0, '{"id":"proj_auto"}');
      if (g === "thread" && s === "section") {
        return req.args?.[2] === "create" ? at(0, '{"id":"s1"}') : at(0, "[]");
      }
      if (g === "thread" && s === "show") return at(0, showJson(o.showStatus));
      if (g === "thread" && s === "spawn") return at(0, JSON.stringify({ id: NEW }));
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

// continuing is not on telar's RunnerWakeInput yet (outOfScope: the telar half), so the input is
// built as a value: the runner reads it from the input when present.
function wake(f: Fake, continuing: boolean | undefined) {
  const input = {
    seat: wakeSeat,
    prompt: "you have work",
    ref: OLD,
    options: { project: "p1" },
    ...(continuing !== undefined ? { continuing } : {}),
  };
  return bbRunner.wake(input, f.powers);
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

describe("guild outcome 8 proof: idle against cache TTL, no idle park, continuing never rotates", () => {
  it("rotates a routed seat idle past its account's cacheTtlMs onto a fresh thread", () => {
    const f = fake({
      rules: rules(HOUR),
      holder: routedHolder("2026-12-06T10:30:00.000Z"),
      showStatus: "idle",
    });
    const report = wake(f, false);
    expect(report.ref).toBe(NEW);
    expect(verbs(f.calls, "spawn")).toHaveLength(1);
  });

  it("resumes the same thread on a continuing wake idle past cacheTtlMs: no spawn, no stop", () => {
    const f = fake({
      rules: rules(HOUR),
      holder: routedHolder("2026-12-06T10:30:00.000Z"),
      showStatus: "idle",
    });
    const report = wake(f, true);
    expect(report.ref).toBe(OLD);
    expect(verbs(f.calls, "spawn")).toEqual([]);
    expect(stoppedOrArchivedOld(f.calls)).toBe(false);
    expect(verbs(f.calls, "tell").map((c) => c.args?.[2])).toEqual([OLD]);
  });

  it("resumes the same thread when the last turn ended inside cacheTtlMs", () => {
    const f = fake({
      rules: rules(HOUR),
      holder: routedHolder("2026-12-06T11:30:00.000Z"),
      showStatus: "idle",
    });
    const report = wake(f, false);
    expect(report.ref).toBe(OLD);
    expect(verbs(f.calls, "spawn")).toEqual([]);
    expect(verbs(f.calls, "tell").map((c) => c.args?.[2])).toEqual([OLD]);
  });

  it("never rotates on idle when the account has no cacheTtlMs", () => {
    const f = fake({
      rules: rules(undefined),
      holder: routedHolder("2026-12-06T06:00:00.000Z"),
      showStatus: "idle",
    });
    const report = wake(f, false);
    expect(report.ref).toBe(OLD);
    expect(verbs(f.calls, "spawn")).toEqual([]);
    expect(stoppedOrArchivedOld(f.calls)).toBe(false);
  });

  it("never rotates a thread that is running a turn, however long since the last turn ended", () => {
    const f = fake({
      rules: rules(HOUR),
      holder: routedHolder("2026-12-06T06:00:00.000Z"),
      showStatus: "active",
    });
    const report = wake(f, false);
    expect(report.ref).toBe(OLD);
    expect(verbs(f.calls, "spawn")).toEqual([]);
    expect(stoppedOrArchivedOld(f.calls)).toBe(false);
  });

  it("never rotates an unrouted seat on idle", () => {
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
