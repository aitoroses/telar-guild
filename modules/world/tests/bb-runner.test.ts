import { describe, expect, it } from "vitest";
import type { RunnerPowers, RunnerProcessRequest, RunnerProcessResult } from "telar/spec";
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

describe("guild/runner/bb/1", () => {
  it("builds bb CLI args, parses JSON, admits options, and derives grants", () => {
    const args = bbSpawnArgs({
      title: "telar acme s-1 · lead",
      project: "p1",
      environment: "e1",
      parentThread: "thr_p",
      provider: "anthropic",
      model: "sonnet",
      effort: "high",
    });
    expect(args.join(" ")).toBe(
      "thread spawn --json --title telar acme s-1 · lead --project p1 --environment e1 --parent-thread thr_p --provider anthropic --model sonnet --reasoning-level high --prompt-file -",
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

    expect(parseBbSpawn('{"thread":{"id":"thr_9"}}')).toEqual({ id: "thr_9" });
    expect(
      parseBbShow('{"thread":{"id":"thr_9","status":"active","archivedAt":null}}', "x"),
    ).toEqual({
      id: "thr_9",
      state: "working",
    });
    expect(
      parseBbShow(
        '{"thread":{"id":"thr_9","status":"idle","archivedAt":"2026-11-30T10:00:00Z"}}',
        "x",
      ),
    ).toEqual({
      id: "thr_9",
      state: "ended",
    });
    const log =
      '[{"id":"ev-1","seq":2,"type":"turn/completed","createdAt":"2026-11-30T10:00:05Z","data":{"costUsd":0.15,"usage":{"inputTokens":100,"outputTokens":40}}}]';
    expect(parseBbLogWork(log, "thr_9")).toEqual([
      {
        id: "ev-1",
        startedAt: "2026-11-30T10:00:05Z",
        endedAt: "2026-11-30T10:00:05Z",
        readings: { usd: 0.15, "tokens.input": 100, "tokens.output": 40 },
      },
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

  it("drives wake, poll, and end through powers.process", () => {
    const calls: RunnerProcessRequest[] = [];
    let status: "active" | "idle" | "archived" = "active";
    const powers: RunnerPowers = {
      process(req): RunnerProcessResult {
        calls.push(req);
        const sub = req.args?.[1];
        if (sub === "spawn") return { exitCode: 0, stdout: '{"id":"thr_42"}', stderr: "" };
        if (sub === "log") return { exitCode: 0, stdout: "[]", stderr: "" };
        if (sub !== "show") return { exitCode: 0, stdout: "{}", stderr: "" };
        const archivedAt = status === "archived" ? '"2026-11-30T11:00:00Z"' : "null";
        return {
          exitCode: 0,
          stdout: `{"thread":{"id":"thr_42","status":"${status}","archivedAt":${archivedAt},"completedTurns":1}}`,
          stderr: "",
        };
      },
    };
    const seat = { installation: "acme", seat: "s-000001", role: "lead" };
    expect(bbRunner.wake({ seat, prompt: "first", options: { model: "sonnet" } }, powers)).toEqual({
      ref: "thr_42",
      state: "working",
      labels: { runner: "bb", thread: "thr_42", model: "sonnet" },
    });
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toMatchObject({
      state: "working",
    });
    status = "idle";
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toMatchObject({
      state: "idle",
      work: [{ id: "thr_42:turn:1", readings: {} }],
    });
    expect(bbRunner.wake({ seat, prompt: "second", ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "working",
    });
    status = "archived";
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "ended",
    });
    bbRunner.end({ ref: "thr_42", options: {} }, powers);
    expect(calls.map((c) => c.args?.[1])).toEqual([
      "spawn",
      "show",
      "show",
      "log",
      "tell",
      "show",
      "archive",
    ]);
    expect(calls[0]?.env).toEqual({ TELAR_SEAT: "acme/s-000001" });
    expect(calls[4]?.stdin).toBe("second");
  });
});
