import { describe, expect, it } from "vitest";
import {
  RunnerError,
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
// bb-one-thread-proof.test.ts. Routed capability-aware compaction fallback and holder tracking are
// verified below.

const NOW = "2026-12-06T12:00:00.000Z";
const HOUR = 3_600_000;
const OLD = "thread-old";
const PROVIDER_A = "acp-provider-a";
const PROVIDER_B = "acp-provider-b";

const at = (exitCode: number, stdout: string, stderr = ""): WorldProcessResult => ({
  exitCode,
  stdout,
  stderr,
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

interface RoutedFakeOptions {
  readonly holder?: Readonly<Record<string, string>>;
  readonly prefer?: { readonly account: string; readonly model?: string; readonly effort?: string };
  readonly fallback?: readonly { readonly account: string }[];
  readonly providers?: readonly Readonly<Record<string, unknown>>[];
  readonly onTell?: (
    req: WorldProcessRequest,
    compactFirst: boolean,
  ) => WorldProcessResult | undefined;
}

function routedRules(o: {
  readonly prefer?: { readonly account: string; readonly model?: string; readonly effort?: string };
  readonly fallback?: readonly { readonly account: string }[];
}) {
  return {
    areas: ["web"],
    projects: {},
    accounts: [
      { id: "acct-a", provider: PROVIDER_A, cap: 0.9, enabled: true, cacheTtlMs: HOUR },
      { id: "acct-b", provider: PROVIDER_B, cap: 0.9, enabled: true, cacheTtlMs: HOUR },
    ],
    routing: [
      {
        match: { role: "chief-of-staff" },
        prefer: o.prefer ?? { account: "acct-a" },
        ...(o.fallback !== undefined ? { fallback: o.fallback } : {}),
      },
    ],
  };
}

const idleRoutedHolder = (
  extra: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> => ({
  runner: "bb",
  thread: OLD,
  account: "acct-a",
  routedAccount: "acct-a",
  routedPrefer: "acct-a",
  provider: PROVIDER_A,
  model: "(none)",
  routedModel: "(none)",
  effort: "(none)",
  routedEffort: "(none)",
  pollThread: OLD,
  pollUpdatedAt: String(Date.parse("2026-12-06T10:30:00.000Z")),
  pollRecentTurns: turns("2026-12-06T10:30:00.000Z"),
  ...extra,
});

function fakeRouted(o: RoutedFakeOptions): Fake {
  const calls: WorldProcessRequest[] = [];
  const providers = o.providers ?? [
    { id: PROVIDER_A, available: true },
    { id: PROVIDER_B, available: true },
  ];
  let spawned = 0;
  const powers: WorldPowers = {
    roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
    read: fakeRead({
      rules: routedRules({
        ...(o.prefer !== undefined ? { prefer: o.prefer } : {}),
        ...(o.fallback !== undefined ? { fallback: o.fallback } : {}),
      }),
      seats: [cosSeat(o.holder ?? {})],
    }),
    files: fakeFiles(),
    network() {
      throw new Error("the bb runner makes no network call");
    },
    process(req) {
      calls.push(req);
      const [g, s] = req.args ?? [];
      if (g === "provider" && s === "list") return at(0, JSON.stringify(providers));
      if (g === "thread" && s === "show") return at(0, showJson("idle"));
      if (g === "thread" && s === "list") return at(0, "[]");
      if (g === "thread" && s === "spawn") {
        spawned += 1;
        return at(0, JSON.stringify({ id: `thread-new-${spawned}` }));
      }
      if (g === "thread" && s === "tell" && o.onTell !== undefined) {
        const res = o.onTell(req, req.args?.includes("--compact-first") === true);
        if (res !== undefined) return res;
      }
      return at(0, '{"ok":true}');
    },
  };
  return { calls, powers };
}

function wakeRouted(f: Fake, ref: string | undefined = OLD) {
  return bbRunner.wake(
    {
      seat: wakeSeat,
      prompt: "you have work",
      ...(ref !== undefined ? { ref } : {}),
      options: { project: "p1" },
      continuing: false,
      debts: [],
    },
    f.powers,
  );
}

describe("guild/runner/bb idle compaction: capability-aware fallback", () => {
  it("(a) falls back in-wake to plain tell with plain prompt on 409 refusal and records compactionUnsupportedProvider", () => {
    const f = fakeRouted({
      holder: idleRoutedHolder(),
      fallback: [{ account: "acct-b" }],
      onTell(_req, compactFirst) {
        if (compactFirst) {
          return at(1, "", "HTTP 409 Conflict: manual compaction is not supported by provider");
        }
        return at(0, '{"ok":true}');
      },
    });
    const report = wakeRouted(f);
    expect(report.ref).toBe(OLD);
    expect(report.state).toBe("working");
    expect(report.holder?.["compactionUnsupportedProvider"]).toBe(PROVIDER_A);
    expect(report.holder?.["failedAccounts"]).toBeUndefined();
    expect(verbs(f.calls, "spawn")).toEqual([]);
    expect(stoppedOrArchivedOld(f.calls)).toBe(false);
    expect(f.calls.some((c) => c.args?.[0] === "provider" && c.args[1] === "list")).toBe(false);
    const tells = verbs(f.calls, "tell");
    expect(tells).toHaveLength(2);
    expect(tells[0]?.args).toContain("--compact-first");
    expect(tells[0]?.stdin).toContain("after compaction");
    expect(tells[1]?.args).not.toContain("--compact-first");
    expect(tells[1]?.stdin).toBe("you have work");
  });

  it("(b) skips idleCompaction on the next idle wake for the same provider and preserves holder key on unrelated updates", () => {
    const baseHolder = idleRoutedHolder({ compactionUnsupportedProvider: PROVIDER_A });
    const f = fakeRouted({ holder: baseHolder });
    const report = wakeRouted(f);
    expect(report.ref).toBe(OLD);
    expect(report.state).toBe("working");
    expect(report.holder).toBeUndefined();
    expect(verbs(f.calls, "show")).toEqual([]);
    expect(f.calls.some((c) => c.args?.[0] === "provider" && c.args[1] === "list")).toBe(false);
    const tells = verbs(f.calls, "tell");
    expect(tells).toHaveLength(1);
    expect(tells[0]?.args).not.toContain("--compact-first");
    expect(tells[0]?.stdin).toBe("you have work");

    // An unrelated same-provider holder update (model change) omits compactionUnsupportedProvider so telar preserves it.
    const fModel = fakeRouted({
      holder: baseHolder,
      prefer: { account: "acct-a", model: "model-v2" },
    });
    const modelReport = wakeRouted(fModel);
    expect(modelReport.holder).toBeDefined();
    expect(modelReport.holder).not.toHaveProperty("compactionUnsupportedProvider");
    expect(verbs(fModel.calls, "show")).toEqual([]);
    expect(verbs(fModel.calls, "tell")[0]?.args).not.toContain("--compact-first");
  });

  it("(c) clears compactionUnsupportedProvider on rotation to a supporting provider and seeds it when supportsCompaction is false", () => {
    const toSupporting = fakeRouted({
      holder: idleRoutedHolder({ compactionUnsupportedProvider: PROVIDER_A }),
      prefer: { account: "acct-b" },
      providers: [
        { id: PROVIDER_A, available: true },
        { id: PROVIDER_B, available: true, info: { capabilities: { supportsCompaction: true } } },
      ],
    });
    const r1 = wakeRouted(toSupporting);
    expect(r1.ref).not.toBe(OLD);
    expect(r1.holder?.["compactionUnsupportedProvider"]).toBe("(none)");

    const toUnsupported = fakeRouted({
      holder: idleRoutedHolder(),
      prefer: { account: "acct-b" },
      providers: [
        { id: PROVIDER_A, available: true },
        { id: PROVIDER_B, available: true, info: { capabilities: { supportsCompaction: false } } },
      ],
    });
    const r2 = wakeRouted(toUnsupported);
    expect(r2.ref).not.toBe(OLD);
    expect(r2.holder?.["compactionUnsupportedProvider"]).toBe(PROVIDER_B);
  });

  it("(d) spawn with supportsCompaction: false records compactionUnsupportedProvider and skips even the first --compact-first", () => {
    const spawnFake = fakeRouted({
      providers: [
        { id: PROVIDER_A, available: true, info: { capabilities: { supportsCompaction: false } } },
      ],
    });
    const spawned = wakeRouted(spawnFake, undefined);
    expect(spawned.holder?.["compactionUnsupportedProvider"]).toBe(PROVIDER_A);

    const idleWake = fakeRouted({
      holder: {
        ...idleRoutedHolder(),
        compactionUnsupportedProvider: spawned.holder?.["compactionUnsupportedProvider"] ?? "",
      },
    });
    wakeRouted(idleWake);
    expect(verbs(idleWake.calls, "show")).toEqual([]);
    const tells = verbs(idleWake.calls, "tell");
    expect(tells).toHaveLength(1);
    expect(tells[0]?.args).not.toContain("--compact-first");
    expect(tells[0]?.stdin).toBe("you have work");
  });

  it("(e) fails over on status-coded, statusless, and endpoint-outage provider errors during --compact-first without recording compactionUnsupportedProvider", () => {
    for (const stderr of [
      "HTTP 429: rate limit exceeded",
      "HTTP 401: unauthorized session expired",
      "compaction failed: HTTP 503 service temporarily unavailable",
      "Compaction unavailable: provider rate limited",
      "Compaction unavailable: quota exceeded",
      "Unable to compact: unauthorized",
      "Compaction unavailable: provider is currently unavailable",
      "Provider compaction endpoint temporarily unavailable",
    ]) {
      const f = fakeRouted({
        holder: idleRoutedHolder(),
        fallback: [{ account: "acct-b" }],
        onTell(_req, compactFirst) {
          return compactFirst ? at(1, "", stderr) : at(0, '{"ok":true}');
        },
      });
      const report = wakeRouted(f);
      expect(report.ref, stderr).not.toBe(OLD);
      expect(report.holder?.["account"], stderr).toBe("acct-b");
      expect(report.holder?.["compactionUnsupportedProvider"], stderr).toBe("(none)");
      expect(report.holder?.["failedAccounts"], stderr).toContain("acct-a");
      expect(verbs(f.calls, "tell"), stderr).toHaveLength(1);
    }
  });

  it("throws RUNNER_ERROR on busy-thread 409 and HTTP 404 during --compact-first without retrying or caching refusal, while falling back on affirmative capability refusals", () => {
    for (const stderr of [
      "HTTP 409 Conflict: cannot compact while a turn is running",
      "HTTP 404: compaction unavailable",
    ]) {
      const f = fakeRouted({
        holder: idleRoutedHolder(),
        fallback: [{ account: "acct-b" }],
        onTell(_req, compactFirst) {
          return compactFirst ? at(1, "", stderr) : at(0, '{"ok":true}');
        },
      });
      expect(() => wakeRouted(f), stderr).toThrow(RunnerError);
      expect(verbs(f.calls, "tell"), stderr).toHaveLength(1);
    }

    for (const stderr of [
      "HTTP 409 Conflict: manual compaction is disabled",
      "HTTP 409 Conflict: Provider does not support manual context compaction",
      "HTTP 409: no manual context compaction",
      "compaction_unsupported",
    ]) {
      const f = fakeRouted({
        holder: idleRoutedHolder(),
        fallback: [{ account: "acct-b" }],
        onTell(_req, compactFirst) {
          return compactFirst ? at(1, "", stderr) : at(0, '{"ok":true}');
        },
      });
      const report = wakeRouted(f);
      expect(report.ref, stderr).toBe(OLD);
      expect(report.holder?.["compactionUnsupportedProvider"], stderr).toBe(PROVIDER_A);
      expect(verbs(f.calls, "tell"), stderr).toHaveLength(2);
    }
  });

  it("(f) routes a failed fallback plain tell through failover on provider errors and RUNNER_ERROR otherwise", () => {
    const failoverFake = fakeRouted({
      holder: idleRoutedHolder(),
      fallback: [{ account: "acct-b" }],
      onTell(_req, compactFirst) {
        return compactFirst
          ? at(1, "", "HTTP 409 Conflict: compaction_unsupported")
          : at(1, "", "HTTP 429: rate limit exceeded");
      },
    });
    const failoverReport = wakeRouted(failoverFake);
    expect(failoverReport.ref).not.toBe(OLD);
    expect(failoverReport.holder?.["account"]).toBe("acct-b");
    expect(failoverReport.holder?.["failedAccounts"]).toContain("acct-a");
    expect(verbs(failoverFake.calls, "tell")).toHaveLength(2);

    const fatalFake = fakeRouted({
      holder: idleRoutedHolder(),
      fallback: [{ account: "acct-b" }],
      onTell(_req, compactFirst) {
        return compactFirst
          ? at(1, "", "HTTP 409 Conflict: compaction_unsupported")
          : at(1, "", "thread not found");
      },
    });
    expect(() => wakeRouted(fatalFake)).toThrow(RunnerError);
    expect(verbs(fatalFake.calls, "tell")).toHaveLength(2);
  });

  it("clears a stale compactionUnsupportedProvider from another provider on sticky stay", () => {
    const f = fakeRouted({
      holder: idleRoutedHolder({ compactionUnsupportedProvider: PROVIDER_B }),
    });
    const report = wakeRouted(f);
    expect(report.ref).toBe(OLD);
    expect(report.holder?.["compactionUnsupportedProvider"]).toBe("(none)");
    const tells = verbs(f.calls, "tell");
    expect(tells).toHaveLength(1);
    expect(tells[0]?.args).toContain("--compact-first");
  });
});
