import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeFiles, fakeRead, type WorldPowers, type WorldProcessResult } from "telar/spec";
import { bbRunner, calculateUsageUsd } from "../index.ts";

// Proof for guild outcome c-000577, "each work-recorded reading is the delta of its own turn,
// never the session's cumulative total", written from its doneWhen, invariants and outOfScope
// before any build. It drives the bb runner's public poll with a fake bb whose `thread log`
// keeps only the latest contextWindowUsage snapshot, as the real bb does, and asserts only what
// the host observes: the work entries the report returns.

const at = (hms: string): string => `2026-12-02T${hms}Z`;
const ok = (stdout: string): WorldProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  startedAt: at("10:00:00"),
  endedAt: at("10:00:00"),
});

type Ev = { readonly seq: number } & Record<string, unknown>;
const ev = (seq: number, type: string, turnId?: string, hms?: string, data?: unknown): Ev => ({
  seq,
  type,
  ...(turnId === undefined ? {} : { scope: { turnId } }),
  ...(hms === undefined ? {} : { createdAt: at(hms) }),
  ...(data === undefined ? {} : { data }),
});
const started = (seq: number, t: string, hms: string): Ev => ev(seq, "turn/started", t, hms);
const done = (seq: number, t: string, hms: string): Ev => ev(seq, "turn/completed", t, hms);
const snapshot = (seq: number, t: string, hms: string, amount: number): Ev =>
  ev(seq, "thread/contextWindowUsage/updated", t, hms, {
    contextWindowUsage: { cost: { amount, currency: "USD" } },
  });
const header = (sessionId: string, env: Record<string, string>): readonly Ev[] => [
  ev(1, "thread/identity", undefined, undefined, { providerThreadId: sessionId }),
  ev(2, "provider.env-resolved", undefined, undefined, { env }),
];

function harness(workspacePath?: string) {
  let holder: Record<string, string> = { runner: "bb", thread: "thread-1" };
  let updatedAt = 100;
  return {
    poll: (events: readonly Ev[]) => {
      updatedAt += 100;
      const seat = {
        id: "s-1",
        role: "builder",
        binding: { kind: "all" as const },
        labels: {},
        phase: "active" as const,
        holder,
        eligibleFor: [],
      };
      const powers: WorldPowers = {
        read: fakeRead({ seats: [seat] }),
        roots: {},
        files: fakeFiles(),
        network: () => {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "python3") {
            const res = spawnSync(req.executable, [...(req.args ?? [])], {
              input: req.stdin ?? "",
              encoding: "utf8",
            });
            return { ...ok(res.stdout ?? ""), exitCode: res.status ?? 1, stderr: res.stderr ?? "" };
          }
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return ok(
              JSON.stringify({
                thread: {
                  id: "thread-1",
                  providerId: "acp-claude-primary",
                  updatedAt,
                  status: "idle",
                },
                ...(workspacePath === undefined
                  ? {}
                  : { environment: { id: "env_1", path: workspacePath } }),
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            const i = req.args?.indexOf("--after-seq") ?? -1;
            const after = i >= 0 ? Number(req.args?.[i + 1]) : undefined;
            return ok(
              JSON.stringify({
                events: events.filter((e) => after === undefined || e.seq > after),
              }),
            );
          }
          return ok("{}");
        },
      };
      const rep = bbRunner.poll({ ref: "thread-1", options: {} }, powers);
      for (const [k, v] of Object.entries(rep.holder ?? {}))
        if (v !== undefined) holder = { ...holder, [k]: v };
      return rep.work ?? [];
    },
  };
}

type Work = ReturnType<ReturnType<typeof harness>["poll"]>[number];
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const evidenceOf = (w: Work | undefined): Record<string, unknown> => {
  const e: unknown = w?.evidence;
  return isRec(e) ? e : {};
};
const usdOf = (w: Work | undefined): unknown => {
  const r = evidenceOf(w)["readings"];
  return isRec(r) ? r["usd"] : undefined;
};
const usdById = (work: readonly Work[]): Record<string, unknown> =>
  Object.fromEntries(work.map((w) => [w.id, usdOf(w)]));
const numbers = (work: readonly Work[]): number[] =>
  work.map(usdOf).filter((u): u is number => typeof u === "number");
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

function withClaudeTranscript<T>(
  messages: readonly (readonly [string, string, number, number])[],
  fn: (workspace: string, env: Record<string, string>) => T,
): T {
  const box = mkdtempSync(join(tmpdir(), "guild-turn-usd-proof-"));
  try {
    const home = join(box, "claude");
    const ws = join(box, "ws");
    mkdirSync(ws, { recursive: true });
    const proj = join(home, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
    mkdirSync(proj, { recursive: true });
    writeFileSync(
      join(proj, "sess-1.jsonl"),
      messages
        .map(([hms, id, input, output]) =>
          JSON.stringify({
            type: "assistant",
            timestamp: at(hms),
            message: {
              id,
              model: "claude-opus-5-5",
              usage: { input_tokens: input, output_tokens: output },
            },
          }),
        )
        .join("\n"),
    );
    return fn(ws, { CLAUDE_CONFIG_DIR: home });
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
}
const priced = (input: number, output: number): number => {
  const usd = calculateUsageUsd("claude-opus-5-5", {
    input,
    output,
    cacheRead: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
  });
  if (usd === undefined) throw new Error("no pricing for claude-opus-5-5");
  return usd;
};

describe("a work-recorded reading is the delta of its own turn (c-000577)", () => {
  it("(a) two turns completed in one poll with only the last snapshot: neither carries the session total", () => {
    // t1 is the thread's first turn and t2 follows it; bb kept only t2's snapshot, the total.
    const [p1, p2] = [priced(500_000, 40_000), priced(10_000, 2_000)];
    withClaudeTranscript(
      [
        ["10:00:05", "m1", 500_000, 40_000],
        ["10:01:05", "m2", 10_000, 2_000],
      ],
      (ws, env) => {
        const h = harness(ws);
        const work = h.poll([
          ...header("sess-1", env),
          started(3, "t1", "10:00:00"),
          done(4, "t1", "10:00:10"),
          started(5, "t2", "10:01:00"),
          snapshot(6, "t2", "10:01:08", p1 + p2),
          done(7, "t2", "10:01:10"),
        ]);
        expect(work.map((w) => w.id)).toEqual(["t1", "t2"]);
        const usd = usdById(work);
        expect(usd["t1"]).toBeCloseTo(p1, 6);
        expect(usd["t2"]).toBeCloseTo(p2, 6);
        expect(sum(numbers(work))).toBeLessThanOrEqual(p1 + p2 + 1e-9);
        for (const w of work) expect(evidenceOf(w)["readingsScope"]).toBe("turn");
      },
    );
  });

  it("(b) two turns in two polls, t1 closed with only a stream snapshot: t2 records no usd", () => {
    // t1's cost report (turn/usage) may still arrive a poll later, so t2's stream delta could carry
    // t1's tail. With no transcript and no t1 turn/usage the delta is not known to be t2's own.
    const h = harness();
    const first = h.poll([
      ...header("sess-1", {}),
      started(3, "t1", "10:00:00"),
      snapshot(4, "t1", "10:00:08", 6.2816574),
      done(5, "t1", "10:00:10"),
    ]);
    expect(numbers(first)).toHaveLength(1);
    expect(numbers(first)[0]).toBeCloseTo(6.2816574, 6);
    const second = h.poll([
      started(6, "t2", "10:01:00"),
      snapshot(7, "t2", "10:01:08", 6.4012435),
      done(8, "t2", "10:01:10"),
    ]);
    expect(second.map((w) => w.id)).toEqual(["t2"]);
    expect(usdOf(second[0])).toBeUndefined();
    for (const w of [...first, ...second]) {
      if (evidenceOf(w)["readings"] !== undefined)
        expect(evidenceOf(w)["readingsScope"]).toBe("turn");
    }
    expect(sum([...numbers(first), ...numbers(second)])).toBeLessThanOrEqual(6.4012435 + 1e-9);
  });

  it("(b2) t2 has a transcript per-turn usd: t2 records that value, not the stream delta", () => {
    const p2 = priced(10_000, 2_000);
    withClaudeTranscript(
      [
        ["10:00:05", "m1", 500_000, 40_000],
        ["10:01:05", "m2", 10_000, 2_000],
      ],
      (ws, env) => {
        const h = harness(ws);
        const first = h.poll([
          ...header("sess-1", env),
          started(3, "t1", "10:00:00"),
          snapshot(4, "t1", "10:00:08", 6.2816574),
          done(5, "t1", "10:00:10"),
        ]);
        const second = h.poll([
          started(6, "t2", "10:01:00"),
          snapshot(7, "t2", "10:01:08", 6.4012435),
          done(8, "t2", "10:01:10"),
        ]);
        expect(second.map((w) => w.id)).toEqual(["t2"]);
        expect(numbers(second)).toHaveLength(1);
        expect(numbers(second)[0]).toBeCloseTo(p2, 6);
        for (const w of [...first, ...second]) {
          if (evidenceOf(w)["readings"] !== undefined)
            expect(evidenceOf(w)["readingsScope"]).toBe("turn");
        }
      },
    );
  });

  it("(b3) t1's turn/usage is seen before the baseline snapshot: t2 records the stream delta of its own turn", () => {
    const h = harness();
    const first = h.poll([
      ...header("sess-1", {}),
      started(3, "t1", "10:00:00"),
      ev(4, "turn/usage", "t1", "10:00:07", { cost: { amount: 6.2816574, currency: "USD" } }),
      snapshot(5, "t1", "10:00:08", 6.2816574),
      done(6, "t1", "10:00:10"),
    ]);
    expect(numbers(first)).toHaveLength(1);
    expect(numbers(first)[0]).toBeCloseTo(6.2816574, 6);
    const second = h.poll([
      started(7, "t2", "10:01:00"),
      snapshot(8, "t2", "10:01:08", 6.4012435),
      done(9, "t2", "10:01:10"),
    ]);
    expect(second.map((w) => w.id)).toEqual(["t2"]);
    expect(numbers(second)).toHaveLength(1);
    expect(numbers(second)[0]).toBeCloseTo(0.1195861, 6);
    expect(evidenceOf(second[0])["readingsScope"]).toBe("turn");
    expect(sum([...numbers(first), ...numbers(second)])).toBeLessThanOrEqual(6.4012435 + 1e-9);
  });

  it("(c) a snapshot below the baseline never produces a negative usd, and t3 without t2's turn/usage records no usd", () => {
    const h = harness();
    h.poll([
      ...header("sess-1", {}),
      started(3, "t1", "10:00:00"),
      snapshot(4, "t1", "10:00:08", 6.4),
      done(5, "t1", "10:00:10"),
    ]);
    const restart = h.poll([
      started(6, "t2", "10:01:00"),
      snapshot(7, "t2", "10:01:08", 0.5),
      done(8, "t2", "10:01:10"),
    ]);
    for (const usd of numbers(restart)) expect(usd).toBeGreaterThanOrEqual(0);
    expect(sum(numbers(restart))).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(usdOf(restart[0])).toBeUndefined();
    // t2 has no turn/usage, so 0.5 is not a known closing total of t2: t3 cannot be charged against it.
    const after = h.poll([
      started(9, "t3", "10:02:00"),
      snapshot(10, "t3", "10:02:08", 0.62),
      done(11, "t3", "10:02:10"),
    ]);
    expect(after.map((w) => w.id)).toEqual(["t3"]);
    expect(usdOf(after[0])).toBeUndefined();
  });

  it("(c2) t2's turn/usage (0.5) is seen before its restart snapshot: t3 records 0.12 from the stream", () => {
    const h = harness();
    h.poll([
      ...header("sess-1", {}),
      started(3, "t1", "10:00:00"),
      snapshot(4, "t1", "10:00:08", 6.4),
      done(5, "t1", "10:00:10"),
    ]);
    const restart = h.poll([
      started(6, "t2", "10:01:00"),
      ev(7, "turn/usage", "t2", "10:01:07", { cost: { amount: 0.5, currency: "USD" } }),
      snapshot(8, "t2", "10:01:08", 0.5),
      done(9, "t2", "10:01:10"),
    ]);
    for (const usd of numbers(restart)) expect(usd).toBeGreaterThanOrEqual(0);
    expect(sum(numbers(restart))).toBeLessThanOrEqual(0.5 + 1e-9);
    const after = h.poll([
      started(10, "t3", "10:02:00"),
      snapshot(11, "t3", "10:02:08", 0.62),
      done(12, "t3", "10:02:10"),
    ]);
    expect(numbers(after)).toHaveLength(1);
    expect(numbers(after)[0]).toBeCloseTo(0.12, 6);
  });

  it("(d) a rotated seat's first turn on its new thread records only its own snapshot", () => {
    const fresh = harness();
    const work = fresh.poll([
      ...header("sess-new", {}),
      started(3, "t1", "10:00:00"),
      snapshot(4, "t1", "10:00:08", 0.3),
      done(5, "t1", "10:00:10"),
    ]);
    expect(numbers(work)).toHaveLength(1);
    expect(numbers(work)[0]).toBeCloseTo(0.3, 6);
    expect(evidenceOf(work[0])["readingsScope"]).toBe("turn");
  });

  it("(e) no transcript and a snapshot spanning two turns: no usd is recorded, never 0 and never the total", () => {
    const h = harness();
    const work = h.poll([
      ...header("sess-1", {}),
      started(3, "t1", "10:00:00"),
      done(4, "t1", "10:00:10"),
      started(5, "t2", "10:01:00"),
      snapshot(6, "t2", "10:01:08", 6.4012435),
      done(7, "t2", "10:01:10"),
    ]);
    expect(work.map((w) => w.id)).toEqual(["t1", "t2"]);
    const [first, second] = work;
    // The only snapshot is t2's and covers t1 too: the delta cannot be split, so t2 gets none.
    expect(usdOf(second)).toBeUndefined();
    // t1 is the thread's first turn, but its snapshot is the later turn's; it is not charged the total.
    expect(usdOf(first)).toBeUndefined();
  });

  it("(f) work ids keep their form so (seat, work) dedupe still holds on a replayed poll", () => {
    const h = harness();
    const events = [
      ...header("sess-1", {}),
      started(3, "t1", "10:00:00"),
      snapshot(4, "t1", "10:00:08", 0.3),
      done(5, "t1", "10:00:10"),
    ];
    expect(h.poll(events).map((w) => w.id)).toEqual(["t1"]);
    // Nothing new in the log: nothing is reported twice.
    expect(h.poll(events)).toEqual([]);
  });
});
