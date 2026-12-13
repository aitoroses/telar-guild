import { describe, expect, it } from "vitest";
import { RunnerError } from "telar/spec";
import { parseBbCompletedTurns, parseBbShow } from "../index.ts";

import { logEv, mkShowReply, pLog, rd, showReply, ts } from "./bb-usage-fixtures.ts";

const idEv = (seq: number, d: Record<string, unknown> = { providerThreadId: "pt-1" }) =>
  logEv(seq, "thread/identity", d);
const sEv = (seq: number) =>
  logEv(seq, "turn/started", { sessionId: "rt-fallback" }, "t5", "10:03:00");

describe("bb-cli: parseBbShow workspacePath", () => {
  it("extracts environment.path across working, idle, and ended states and preserves errors", () => {
    expect(showReply({ status: "active" }, "/srv/w1")).toEqual({
      id: "thr_1",
      state: "working",
      providerId: "acp-gpt6",
      updatedAt: 1_796_042_070_939,
      workspacePath: "/srv/w1",
    });
    for (const [thread, state, ws] of [
      [{ status: "idle" }, "idle", "/srv/w2"],
      [{ status: "error" }, "idle", "/srv/w3"],
      [{ status: "idle", archivedAt: 123 }, "ended", "/srv/w4"],
    ] as const)
      expect(showReply(thread, ws)).toMatchObject({ state, workspacePath: ws });
    expect([undefined, ""].map((p) => showReply({ status: "idle" }, p).workspacePath)).toEqual([
      undefined,
      undefined,
    ]);
    for (const [raw, err] of [
      ["{bad", /^bb thread show returned invalid JSON:/],
      ["[]", "bb thread show did not return a JSON object"],
      [
        mkShowReply({ status: "mystery" }, "/srv/ws"),
        "bb thread show returned unexpected status: mystery",
      ],
    ] as const) {
      expect(() => parseBbShow(raw, "fb")).toThrowError(RunnerError);
      expect(() => parseBbShow(raw, "fb")).toThrowError(err);
    }
  });
});

describe("bb-log: thread metadata and forward-compatible native per-turn usage", () => {
  it("extracts providerThreadId, transcriptHome, executionModel, and multi-shape native usage", () => {
    const res = parseBbCompletedTurns(
      `{"events":[${[
        `{"seq":1,"type":"thread/identity","data":{"providerThreadId":"pt-thread-1"}}`,
        `{"seq":2,"type":"provider.env-resolved","data":{"entries":[{"name":"PATH","value":"/usr/bin"},{"name":"CODEX_HOME","value":"/srv/codex-home"}]}}`,
        `{"seq":3,"type":"client/turn/requested","data":{"execution":{"model":"gpt-6.2-sol"}}}`,
        `{"seq":4,"type":"turn/started","scope":{"turnId":"t1"},"createdAt":"${ts("10:00:00")}"}`,
        `{"seq":5,"type":"turn/completed","scope":{"turnId":"t1"},"createdAt":"${ts("10:00:05")}","data":{"usage":{"inputTokens":10000,"outputTokens":2000,"cacheReadTokens":5000,"cacheWriteTokens":1000,"costUsd":0.045,"model":"claude-opus-5-5","speed":"fast","account":"acct-a","runtime":"cli"}}}`,
        `{"seq":6,"type":"turn/started","scope":{"turnId":"t2"},"createdAt":"${ts("10:01:00")}"}`,
        `{"seq":7,"type":"turn/completed","scope":{"turnId":"t2"},"createdAt":"${ts("10:01:05")}","data":{"turnUsage":{"input_tokens":4000,"output_tokens":500,"cache_read_input_tokens":1000,"cache_creation_input_tokens":200,"cost":{"amount":0.012,"currency":"USD"},"model_id":"claude-sonnet-5-5"}}}`,
        `{"seq":8,"type":"turn/started","scope":{"turnId":"t3"},"createdAt":"${ts("10:02:00")}"}`,
        `{"seq":9,"type":"turn/usage","scope":{"turnId":"t3"},"data":{"tokens":{"input":3000,"output":600,"cacheWrite5m":300,"cacheWrite1h":200},"model":"gpt-6.2-sol","cost":{"amount":99,"currency":"EUR"}}}`,
        `{"seq":10,"type":"turn/completed","scope":{"turnId":"t3"},"createdAt":"${ts("10:02:08")}","data":{"readings":{"tokens.cacheRead":700,"usd":0.015}}}`,
      ].join(",")}]}`,
    );
    expect([res.providerThreadId, res.transcriptHome, res.executionModel]).toEqual([
      "pt-thread-1",
      "/srv/codex-home",
      "gpt-6.2-sol",
    ]);
    expect(res.turns.map((t) => t.nativeUsage)).toEqual([
      {
        readings: rd(10_000, 2_000, 5_000, 1_000, 0.045),
        model: "claude-opus-5-5",
        speed: "fast",
        account: "acct-a",
        runtime: "cli",
      },
      { readings: rd(4_000, 500, 1_000, 200, 0.012), model: "claude-sonnet-5-5" },
      { readings: rd(3_000, 600, 700, 500, 0.015), model: "gpt-6.2-sol" },
    ]);

    const envRes = pLog([
      logEv(1, "turn/started", { sessionId: "sid-4" }, "t4", "10:03:00"),
      logEv(2, "provider.env-resolved", { env: { CLAUDE_CONFIG_DIR: "/srv/claude-cfg" } }),
      logEv(3, "turn/completed", undefined, "t4", "10:03:02"),
    ]);
    expect([envRes.providerThreadId, envRes.transcriptHome, envRes.transcriptHomes]).toEqual([
      "sid-4",
      "/srv/claude-cfg",
      { claude: "/srv/claude-cfg" },
    ]);
    expect(envRes.turns[0]?.nativeUsage).toBeUndefined();

    // Strict precedence: explicit providerThreadId > sessionId > generic threadId/id fallbacks
    const doneT5 = logEv(4, "turn/completed", undefined, "t5", "10:03:02");
    for (const [evs, want] of [
      [[idEv(1), sEv(2), doneT5], "pt-1"],
      [[sEv(1), idEv(2), doneT5], "pt-1"],
      [[idEv(1), idEv(2, { threadId: "tid-g" }), idEv(3, { id: "id-g" }), doneT5], "pt-1"],
      [[idEv(1, { threadId: "tid-g", sessionId: "sid-same" })], "sid-same"],
      [[sEv(1), idEv(2, { threadId: "tid-g" }), doneT5], "rt-fallback"],
      [[idEv(1, { threadId: "tid-only" })], "tid-only"],
    ] as const)
      expect(pLog(evs).providerThreadId).toBe(want);

    // Late turn/usage after turn/completed: same-batch merges into turn; subsequent poll reports trailing
    const lateEv = logEv(
      3,
      "turn/usage",
      { inputTokens: 800, outputTokens: 120, costUsd: 0.009 },
      "t-late",
      "10:04:06",
    );
    const batch = [
      logEv(1, "turn/started", undefined, "t-late", "10:04:00"),
      logEv(2, "turn/completed", undefined, "t-late", "10:04:05"),
      lateEv,
    ];
    const wantLate = { readings: rd(800, 120, undefined, undefined, 0.009) };
    const same = pLog(batch);
    expect([same.lastSeq, same.turns[0]?.nativeUsage, same.trailingNativeUsageEvents]).toEqual([
      3,
      wantLate,
      undefined,
    ]);
    const trail = [{ turnId: "t-late", seq: 3, at: ts("10:04:06.000"), usage: wantLate }];
    for (const r of [pLog([lateEv], 2), pLog([lateEv]), pLog(batch, 2)]) {
      expect([r.turns, r.lastSeq, r.trailingNativeUsageEvents]).toEqual([[], 3, trail]);
    }
  });
});
