import { describe, expect, it } from "vitest";
import {
  RunnerError,
  type RunnerPowers,
  type RunnerProcessRequest,
  type RunnerProcessResult,
} from "telar/spec";
import {
  BB_RUNNER_ID,
  bbArchiveArgs,
  bbRunner,
  bbShowArgs,
  bbSpawnArgs,
  bbTellArgs,
  deriveRunnerProcessGrants,
  parseBbLogWork,
  parseBbShow,
  parseBbSpawn,
  resolveParentThread,
} from "../index.ts";

/** Recorded from `bb thread show --json` with redacted ids. */
const fakeBbShowJson = (
  o: { id?: string; status?: string; archivedAt?: number | null; deletedAt?: number | null } = {},
): string => {
  const status = o.status ?? "active";
  return JSON.stringify({
    thread: {
      id: o.id ?? "thread-fake-1",
      projectId: "proj_fake_1",
      environmentId: "env_fake_1",
      providerId: "acp-antigravity",
      title: "telar acme s-000001 · lead",
      status,
      parentThreadId: null,
      archivedAt: o.archivedAt ?? null,
      deletedAt: o.deletedAt ?? null,
      createdAt: 1796035096770,
      updatedAt: 1796042070939,
      runtime: { displayStatus: status },
    },
  });
};

/** Recorded from `bb thread log --json` with redacted ids (no completion/usage events yet). */
const REAL_BB_LOG_JSON =
  '[{"id":"evt_1","scope":{"kind":"thread"},"threadId":"thread-fake-1","seq":1,"createdAt":1796035096774,"type":"client/turn/requested","data":{"direction":"outbound","source":"spawn"}},' +
  '{"id":"evt_2","scope":{"kind":"thread"},"threadId":"thread-fake-1","seq":2,"createdAt":1796035097000,"type":"turn/started","data":{}},' +
  '{"id":"evt_3","scope":{"kind":"thread"},"threadId":"thread-fake-1","seq":3,"createdAt":1796035099500,"type":"item/completed","data":{}}]';

describe("guild/runner/bb/1", () => {
  it("builds bb CLI args, admits options, and derives grants", () => {
    const args = bbSpawnArgs({
      title: "telar acme s-1 · lead",
      project: "p1",
      environment: "e1",
      parentThread: "thr_p",
      provider: "acp-antigravity",
      model: "sonnet",
      effort: "high",
    });
    expect(args.join(" ")).toBe(
      "thread spawn --json --title telar acme s-1 · lead --project p1 --environment e1 --parent-thread thr_p --provider acp-antigravity --model sonnet --reasoning-level high --prompt-file -",
    );
    expect([
      bbTellArgs("t1").join(" "),
      bbShowArgs("t1").join(" "),
      bbArchiveArgs("t1").join(" "),
    ]).toEqual([
      "thread tell t1 --mode queue --message-file -",
      "thread show t1 --json",
      "thread archive t1 --json",
    ]);

    expect(bbRunner.admitOptions({ model: "opus", effort: "xhigh" })).toEqual({
      ok: true,
      value: { model: "opus", effort: "xhigh" },
    });
    expect(bbRunner.admitOptions({ bogus: "x" })).toMatchObject({
      ok: false,
      issues: [{ path: ["bogus"] }],
    });
    expect(bbRunner.admitOptions({ effort: "turbo" })).toMatchObject({
      ok: false,
      issues: [{ path: ["effort"] }],
    });
    expect(
      resolveParentThread(
        { installation: "acme", seat: "s-1", role: "lead" },
        { parentThread: "thr_r" },
      ),
    ).toBe("thr_r");

    expect(deriveRunnerProcessGrants()).toEqual({
      guild: [{ executable: "bb", argsPrefix: ["thread"] }],
      std: [],
    });
    expect(
      deriveRunnerProcessGrants({
        runner: BB_RUNNER_ID,
        options: { bin: "custom-bb" },
        roles: {
          lead: { binding: "scope" },
          reviewer: { runner: "telar.std/runner/claude-code/1", options: { model: "haiku" } },
          user: { manual: true },
        },
      }),
    ).toEqual({
      guild: [{ executable: "custom-bb", argsPrefix: ["thread"] }],
      std: [{ executable: "claude", argsPrefix: [] }],
    });
  });

  it("parses real bb show and log JSON without inventing data", () => {
    expect(parseBbSpawn('{"thread":{"id":"thread-fake-1"}}')).toEqual({ id: "thread-fake-1" });
    const showCases = [
      [{ status: "active" }, "working"],
      [{ status: "idle" }, "idle"],
      [{ status: "error" }, "idle"],
      [{ status: "idle", archivedAt: 1796042075000 }, "ended"],
      [{ status: "active", deletedAt: 1796042075000 }, "ended"],
    ] as const;
    for (const [input, state] of showCases) {
      expect(parseBbShow(fakeBbShowJson(input), "x")).toEqual({
        id: "thread-fake-1",
        state,
        providerId: "acp-antigravity",
      });
    }
    expect(() => parseBbShow(fakeBbShowJson({ status: "paused" }), "x")).toThrow(RunnerError);

    expect(parseBbLogWork(REAL_BB_LOG_JSON, "thread-fake-1")).toEqual([]);
    const completedLog =
      '[{"id":"e1","seq":1,"type":"turn/started","createdAt":1796035097000,"data":{}},' +
      '{"id":"e2","seq":2,"type":"turn/completed","createdAt":1796035102000,"data":{"costUsd":0.15,"usage":{"inputTokens":100,"outputTokens":40}}},' +
      '{"id":"e3","seq":3,"type":"turn/completed","createdAt":1796035105000,"data":{}}]';
    expect(parseBbLogWork(completedLog, "thread-fake-1")).toEqual([
      {
        id: "e2",
        startedAt: new Date(1796035097000).toISOString(),
        endedAt: new Date(1796035102000).toISOString(),
        readings: { usd: 0.15, "tokens.input": 100, "tokens.output": 40 },
      },
    ]);
  });

  it("drives wake, poll, end, labels (provider not account), and throws on failed show", () => {
    const calls: RunnerProcessRequest[] = [];
    let showReply: RunnerProcessResult = {
      exitCode: 0,
      stdout: fakeBbShowJson({ id: "thr_42", status: "active" }),
      stderr: "",
    };
    const powers: RunnerPowers = {
      process(req): RunnerProcessResult {
        calls.push(req);
        const sub = req.args?.[1];
        if (sub === "spawn") return { exitCode: 0, stdout: '{"id":"thr_42"}', stderr: "" };
        return sub === "show" ? showReply : { exitCode: 0, stdout: "{}", stderr: "" };
      },
    };
    const seat = { installation: "acme", seat: "s-000001", role: "lead" };
    const woke = bbRunner.wake({ seat, prompt: "first", options: { model: "sonnet" } }, powers);
    expect(woke).toEqual({
      ref: "thr_42",
      state: "working",
      labels: { runner: "bb", thread: "thr_42", model: "sonnet" },
    });
    expect(woke.labels?.account).toBeUndefined();

    const polled = bbRunner.poll({ ref: "thr_42", options: { model: "sonnet" } }, powers);
    expect(polled).toEqual({
      ref: "thr_42",
      state: "working",
      labels: { runner: "bb", thread: "thr_42", provider: "acp-antigravity", model: "sonnet" },
    });
    expect(polled.labels?.account).toBeUndefined();

    showReply = {
      exitCode: 0,
      stdout: fakeBbShowJson({ id: "thr_42", status: "idle" }),
      stderr: "",
    };
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "idle",
      labels: { runner: "bb", thread: "thr_42", provider: "acp-antigravity" },
    });
    expect(bbRunner.wake({ seat, prompt: "second", ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "working",
    });

    showReply = { exitCode: 1, stdout: "", stderr: "bb daemon unavailable" };
    expect(() => bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toThrow(RunnerError);

    showReply = {
      exitCode: 0,
      stdout: fakeBbShowJson({ id: "thr_42", status: "idle", archivedAt: 1796042075000 }),
      stderr: "",
    };
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "ended",
    });
    bbRunner.end({ ref: "thr_42", options: {} }, powers);
    expect(calls.map((c) => c.args?.[1])).toEqual([
      "spawn",
      "show",
      "show",
      "tell",
      "show",
      "show",
      "archive",
    ]);
    expect(calls[0]?.env).toEqual({ TELAR_SEAT: "acme/s-000001" });
    expect(calls[3]?.stdin).toBe("second");
  });
});
