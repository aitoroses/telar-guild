import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeRead,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  BB_RUNNER_ID,
  bbArchiveArgs,
  bbRunner,
  bbShowArgs,
  bbSpawnArgs,
  bbTellArgs,
  deriveRunnerProcessGrants,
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

function processResult(exitCode: number, stdout: string, stderr = ""): WorldProcessResult {
  const at = "2026-11-30T10:00:00.000Z";
  return { exitCode, stdout, stderr, startedAt: at, endedAt: at };
}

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
      "thread spawn --json --title telar acme s-1 · lead --parent-notifications off --project p1 --environment e1 --parent-thread thr_p --provider acp-antigravity --model sonnet --reasoning-level high --prompt-file -",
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
        { installation: "acme", seat: "s-1", role: "lead", binding: { kind: "all" } },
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
          lead: {},
          reviewer: { runner: "telar.std/runner/claude-code/1", options: { model: "haiku" } },
          user: { manual: true },
        },
      }),
    ).toEqual({
      guild: [{ executable: "custom-bb", argsPrefix: ["thread"] }],
      std: [{ executable: "claude", argsPrefix: [] }],
    });
  });

  it("parses real bb show JSON without inventing data", () => {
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
  });

  it("drives wake, poll, end, holder (provider not account), and throws on failed show", () => {
    const calls: WorldProcessRequest[] = [];
    let showReply = processResult(0, fakeBbShowJson({ id: "thr_42", status: "active" }));
    const powers: WorldPowers = {
      read: fakeRead(),
      roots: {},
      network() {
        throw new Error("the bb runner makes no network call");
      },
      process(req): WorldProcessResult {
        calls.push(req);
        const sub = req.args?.[1];
        if (sub === "spawn") return processResult(0, '{"id":"thr_42"}');
        return sub === "show" ? showReply : processResult(0, "{}");
      },
    };
    const seat = {
      installation: "acme",
      seat: "s-000001",
      role: "lead",
      binding: { kind: "all" } as const,
    };
    const woke = bbRunner.wake({ seat, prompt: "first", options: { model: "sonnet" } }, powers);
    expect(woke).toEqual({
      ref: "thr_42",
      state: "working",
      holder: { runner: "bb", thread: "thr_42", model: "sonnet" },
    });
    expect(woke.holder?.account).toBeUndefined();

    const polled = bbRunner.poll({ ref: "thr_42", options: { model: "sonnet" } }, powers);
    expect(polled).toEqual({
      ref: "thr_42",
      state: "working",
      holder: { runner: "bb", thread: "thr_42", provider: "acp-antigravity", model: "sonnet" },
    });
    expect(polled.holder?.account).toBeUndefined();

    showReply = processResult(0, fakeBbShowJson({ id: "thr_42", status: "idle" }));
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "idle",
      holder: { runner: "bb", thread: "thr_42", provider: "acp-antigravity" },
    });
    expect(bbRunner.wake({ seat, prompt: "second", ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "working",
    });

    showReply = processResult(1, "", "bb daemon unavailable");
    expect(() => bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toThrow(RunnerError);

    showReply = processResult(
      0,
      fakeBbShowJson({ id: "thr_42", status: "idle", archivedAt: 1796042075000 }),
    );
    expect(bbRunner.poll({ ref: "thr_42", options: {} }, powers)).toEqual({
      ref: "thr_42",
      state: "ended",
    });
    bbRunner.end({ seat, ref: "thr_42", options: {} }, powers);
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
