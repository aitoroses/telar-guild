import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RunnerError, type WorldPowers, type WorldProcessRequest } from "telar/spec";
import {
  TRANSCRIPT_COLLECTOR_GRANT,
  TRANSCRIPT_COLLECTOR_PY,
  classifyBbProviderFamily,
  collectSeatTranscriptUsage,
  isValidProviderThreadId,
  parseBbCompletedTurns,
  parseBbShow,
  resolveTranscriptHome,
} from "../index.ts";

import { claudeMsg, codexCount, cu, ts, turn } from "./bb-usage-fixtures.ts";
import {
  agyEv,
  codexMeta,
  collectReal,
  linkFile,
  logEv,
  mkShowReply,
  pLog,
  procRes,
  rd,
  runRealProcess,
  showReply,
  withTempBox,
  writeJsonl,
} from "./bb-usage-fixtures.ts";

const idEv = (seq: number, d: Record<string, unknown> = { providerThreadId: "pt-1" }) =>
  logEv(seq, "thread/identity", d);
const sEv = (seq: number) =>
  logEv(seq, "turn/started", { sessionId: "rt-fallback" }, "t5", "10:03:00");

describe("bb-transcript-collect: classification, real python3 collection, containment, and fail-soft", () => {
  it("classifies real provider IDs (including acp-gpt6) and validates providerThreadId", () => {
    const groups: readonly (readonly [string, string])[] = [
      ["claude", "claude|claude-code|claude-acp|acp-claude|custom-claude|  Anthropic-Code  "],
      ["codex", "codex|codex-cli|acp-codex|acp-gpt6|  ACP-GPT6  |gpt-6.2-sol|openai-codex"],
      ["antigravity", "antigravity|agy|agy-cli|acp-antigravity|acp-gemini|gemini-4-neon"],
    ];
    for (const [family, raw] of groups) {
      for (const id of raw.split("|")) expect(classifyBbProviderFamily(id)).toBe(family);
    }
    for (const id of ["pi", "strategy", "unknown", "   ", undefined]) {
      expect(classifyBbProviderFamily(id)).toBeUndefined();
    }
    expect(isValidProviderThreadId("sess-01_a.b")).toBe(true);
    const badIds = [undefined, ...",.,..,../escape,a/b,a\\b,a b".split(","), "id\u0000x", "id\n"];
    for (const bad of badIds) expect(isValidProviderThreadId(bad)).toBe(false);
    const { executable, args } = TRANSCRIPT_COLLECTOR_GRANT;
    expect([executable, args, Object.isFrozen(TRANSCRIPT_COLLECTOR_GRANT)]).toEqual([
      "python3",
      ["-I", "-c", TRANSCRIPT_COLLECTOR_PY],
      true,
    ]);
  });

  it("isolates Python startup (-I) from cwd shadow modules, PYTHONPATH, and PYTHONSTARTUP", () => {
    withTempBox((box) => {
      const poison = join(box, "poison");
      const claudeHome = join(box, "claude-iso");
      const ws = join(box, "ws-iso");
      mkdirSync(poison, { recursive: true });
      mkdirSync(ws, { recursive: true });
      writeFileSync(join(poison, "json.py"), 'raise RuntimeError("cwd/PYTHONPATH not isolated")\n');
      const startup = join(poison, "startup.py");
      writeFileSync(startup, 'raise RuntimeError("PYTHONSTARTUP not isolated")\n');
      const projDir = join(claudeHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      writeJsonl(
        join(projDir, "sess-iso.jsonl"),
        claudeMsg("10:00:05", "m-iso", "claude-opus-5-5", {
          input_tokens: 10_000,
          output_tokens: 2_000,
        }),
      );
      const r = collectSeatTranscriptUsage(
        {
          providerId: "claude-code",
          providerThreadId: "sess-iso",
          workspacePath: ws,
          transcriptHome: claudeHome,
          turns: [turn("t1", "10:00:00", "10:00:10")],
        },
        {
          process(req) {
            expect([req.executable, req.args]).toEqual([
              TRANSCRIPT_COLLECTOR_GRANT.executable,
              TRANSCRIPT_COLLECTOR_GRANT.args,
            ]);
            const out = spawnSync(req.executable, [...(req.args ?? [])], {
              cwd: poison,
              env: { ...process.env, PYTHONPATH: poison, PYTHONSTARTUP: startup },
              input: req.stdin ?? "",
              encoding: "utf8",
            });
            return procRes({ exitCode: out.status ?? 1, stdout: out.stdout, stderr: out.stderr });
          },
        },
      );
      expect([r?.holder, r?.readingsByTurn.get("t1")]).toEqual([
        { model: "claude-opus-5-5" },
        rd(10_000, 2_000, undefined, undefined, 0.08),
      ]);
    });
  });

  it("collects only target-seat fixture transcripts across Claude, Codex (acp-gpt6), and Antigravity", () => {
    withTempBox((box) => {
      const claudeHome = join(box, "claude-home");
      const ws = join(box, "ws", "repo_one");
      mkdirSync(ws, { recursive: true });
      const projDir = join(claudeHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      const uOther = { input_tokens: 999_999, output_tokens: 99_999 };
      const uSub = { input_tokens: 5_000, output_tokens: 1_000 };
      const cRows: readonly (readonly [string, string, string, Record<string, unknown>])[] = [
        ["sess-target.jsonl", "10:00:02", "m1", { input_tokens: 10_000, output_tokens: 2_000 }],
        ["sess-target/subagents/a1.jsonl", "10:00:05", "m2", uSub],
        ["sess-other.jsonl", "10:00:03", "m3", uOther],
        ["sess-other/subagents/a2.jsonl", "10:00:04", "m4", uOther],
      ];
      for (const [rel, hms, id, u] of cRows)
        writeJsonl(join(projDir, rel), claudeMsg(hms, id, "claude-opus-5-5", u));
      const wsAlias = join(box, "ws-link");
      symlinkSync(ws, wsAlias);
      const wantC = [{ model: "claude-opus-5-5" }, rd(15_000, 3_000, undefined, undefined, 0.12)];
      for (const wp of [ws, wsAlias, undefined]) {
        const r = collectReal("claude-code", "sess-target", claudeHome, wp);
        expect([r?.holder, r?.readingsByTurn.get("t1")]).toEqual(wantC);
      }

      const [codexHome, agyHome] = [join(box, "codex-home"), join(box, "agy-home")];
      const codexDay = join(codexHome, "sessions/2026/12/02");
      const x1 = codexCount("10:00:04", { total_token_usage: cu(20_000, 2_000, 10_000) });
      const x2 = codexCount("10:00:04", { total_token_usage: cu(999_999, 99_999, 0) });
      const cx = (hms: string, id: string) =>
        join(codexDay, `rollout-2026-12-02T${hms}-${id}.jsonl`);
      writeJsonl(cx("10-00-00", "tid-codex-1"), codexMeta("tid-codex-1"), x1);
      writeJsonl(cx("10-00-00", "tid-other"), codexMeta("tid-other"), x2);
      writeJsonl(cx("10-00-00", "foo-bar"), codexMeta("foo-bar"), x2);
      const codexWant = rd(10_000, 2_000, 10_000, undefined, 0.041);
      const c1 = collectReal("acp-gpt6", "tid-codex-1", codexHome);
      expect([c1?.holder, c1?.readingsByTurn.get("t1")]).toEqual([
        { model: "gpt-6.2-sol" },
        codexWant,
      ]);
      // Overlapping hyphenated session IDs (`foo-bar` vs `bar`) and mismatched session_meta.payload.id
      expect(collectReal("acp-gpt6", "bar", codexHome)).toBeUndefined();
      writeJsonl(cx("10-00-01", "bar"), codexMeta("foo-bar"), x2);
      expect(collectReal("acp-gpt6", "bar", codexHome)).toBeUndefined();
      writeJsonl(cx("10-00-02", "bar"), codexMeta("bar"), x1);
      expect(collectReal("acp-gpt6", "bar", codexHome)?.readingsByTurn.get("t1")).toEqual(
        codexWant,
      );
      expect(
        collectReal("acp-gpt6", "foo-bar", codexHome)?.readingsByTurn.get("t1")?.["tokens.input"],
      ).toBe(999_999);

      const agyLog = (id: string) =>
        join(agyHome, "brain", id, ".system_generated/logs/transcript.jsonl");
      writeJsonl(agyLog("conv-agy-1"), agyEv(10_000, 2_000, 100_000));
      writeJsonl(agyLog("conv-other"), agyEv(500_000, 50_000));
      const agyRes = collectReal("acp-antigravity", "conv-agy-1", agyHome);
      expect([agyRes?.holder, agyRes?.readingsByTurn.get("t1")]).toEqual([
        { model: "gemini-4-neon-high" },
        rd(10_000, 2_000, 100_000, undefined, 0.075),
      ]);

      // Mixed env: CLAUDE_CONFIG_DIR + CODEX_HOME + ANTIGRAVITY_HOME selects Codex home for acp-gpt6
      const homes = { claude: claudeHome, codex: codexHome, antigravity: agyHome };
      const mixedLog = pLog([
        logEv(1, "provider.env-resolved", {
          entries: [
            { name: "CLAUDE_CONFIG_DIR", value: claudeHome },
            { name: "CODEX_HOME", value: codexHome },
            { name: "ANTIGRAVITY_HOME", value: agyHome },
          ],
        }),
      ]);
      expect([mixedLog.transcriptHome, mixedLog.transcriptHomes]).toEqual([undefined, homes]);
      expect(resolveTranscriptHome("codex", { claude: claudeHome }, claudeHome)).toBeUndefined();
      expect(
        collectReal(
          "acp-gpt6",
          "tid-codex-1",
          undefined,
          undefined,
          mixedLog.transcriptHomes,
        )?.readingsByTurn.get("t1"),
      ).toEqual(codexWant);
    });
  });

  it("rejects symlink escapes, in-root cross-seat aliases, and traversal across all three families", () => {
    withTempBox((box) => {
      const outside = join(box, "outside");
      const secClaude = join(outside, "secret.jsonl");
      const secCodex = join(outside, "rollout-2026-12-02T10-00-00-escape-id.jsonl");
      const cRec = claudeMsg("10:00:02", "ms", "claude-opus-5-5", {
        input_tokens: 999,
        output_tokens: 99,
      });
      const xCnt = codexCount("10:00:04", { total_token_usage: cu(999, 99, 0) });
      const [cH, xH, aH] = [join(box, "c-sec"), join(box, "x-sec"), join(box, "a-sec")];
      const otherC = join(cH, "projects/-srv-ws/other-seat.jsonl");
      const otherSub = join(cH, "projects/-srv-ws/other-seat/subagents/b.jsonl");
      const otherX = join(xH, "sessions/2026/rollout-2026-12-02T10-00-00-other-seat.jsonl");
      const otherA = join(aH, "brain/other-seat/.system_generated/logs/transcript.jsonl");
      for (const f of [secClaude, otherC, otherSub]) writeJsonl(f, cRec);
      for (const f of [secCodex, otherX]) writeJsonl(f, codexMeta(), xCnt);
      writeJsonl(otherA, agyEv(999, 99));

      const links: readonly (readonly [string, string])[] = [
        [secClaude, join(cH, "projects/-srv-ws/escape-id.jsonl")],
        [secClaude, join(cH, "projects/-srv-ws/escape-id/subagents/sub.jsonl")],
        [outside, join(cH, "projects/-srv-dir-escape")],
        [secCodex, join(xH, "sessions/2026/rollout-2026-12-02T10-00-00-escape-id.jsonl")],
        [outside, join(xH, "sessions/2026/linked-outside")],
        [secClaude, join(aH, "brain/escape-id/.system_generated/logs/transcript.jsonl")],
        [outside, join(aH, "brain/agy-dir-esc")],
        [otherC, join(cH, "projects/-srv-ws/seat-a.jsonl")],
        [otherSub, join(cH, "projects/-srv-ws/seat-a/subagents/s.jsonl")],
        [otherX, join(xH, "sessions/2026/rollout-2026-12-02T10-00-00-seat-a.jsonl")],
        [otherA, join(aH, "brain/seat-a/.system_generated/logs/transcript.jsonl")],
      ];
      for (const [src, dst] of links) linkFile(src, dst);

      for (const tid of ["escape-id", "seat-a"]) {
        expect(collectReal("claude-code", tid, cH, "/srv/ws")).toBeUndefined();
        expect(collectReal("acp-gpt6", tid, xH)).toBeUndefined();
        expect(collectReal("acp-antigravity", tid, aH)).toBeUndefined();
      }

      for (const badId of ["..", "../outside/secret", "a/b", "a\\b", "id\u0000x", "id\n"]) {
        const res = runRealProcess({
          ...TRANSCRIPT_COLLECTOR_GRANT,
          stdin: JSON.stringify({ family: "claude", providerThreadId: badId, transcriptHome: cH }),
        });
        expect([res.exitCode, JSON.parse(res.stdout)]).toEqual([0, { files: [] }]);
      }
    });
  });

  it("enforces exact process grant and fails soft on process errors, bad JSON, or empty files", () => {
    const calls: WorldProcessRequest[] = [];
    const base = {
      providerId: "acp-gpt6",
      providerThreadId: "tid-1",
      turns: [turn("t1", "10:00:00", "10:00:10")],
    };
    const badRes = [
      { exitCode: 1, stdout: "{}" },
      { stdout: "not-json{" },
      { stdout: '{"files":[]}' },
    ];
    for (const r of badRes) {
      expect(
        collectSeatTranscriptUsage(base, { process: (req) => (calls.push(req), procRes(r)) }),
      ).toBeUndefined();
    }
    expect(
      collectSeatTranscriptUsage(base, {
        process: () => {
          throw new Error("boom");
        },
      }),
    ).toBeUndefined();
    expect(calls).toHaveLength(3);
    const grant = [TRANSCRIPT_COLLECTOR_GRANT.executable, TRANSCRIPT_COLLECTOR_GRANT.args];
    for (const c of calls) expect([c.executable, c.args]).toEqual(grant);
    let spawned = 0;
    const countProc = () => ((spawned += 1), procRes({ stdout: "{}" }));
    for (const bad of [{ providerId: "unknown" }, { providerThreadId: "../bad" }, { turns: [] }]) {
      expect(
        collectSeatTranscriptUsage({ ...base, ...bad }, { process: countProc }),
      ).toBeUndefined();
    }
    expect(spawned).toBe(0);
  });

  it("falls back across transcript families only for UUID providerThreadIds and never probes other stores for opaque non-UUID ids", () => {
    withTempBox((dir) => {
      const uuid = "11111111-2222-3333-4444-555555555555";
      const opaqueId = "opaque-session-42";
      const ws = join(dir, "ws", "repo");
      const claudeHome = join(dir, "claude-home");
      const codexHome = join(dir, "codex-home");
      mkdirSync(ws, { recursive: true });
      mkdirSync(join(codexHome, "sessions"), { recursive: true });
      const slug = ws.replace(/[^A-Za-z0-9-]/g, "-");
      const claudePath = join(claudeHome, "projects", slug, `${uuid}.jsonl`);
      writeJsonl(
        claudePath,
        claudeMsg("10:00:05", "m-gpt6-claude", "claude-opus-5-5", {
          input_tokens: 10_000,
          output_tokens: 2_000,
          cache_read_input_tokens: 20_000,
          cache_creation_input_tokens: 4_000,
        }),
      );
      writeJsonl(
        join(claudeHome, "projects", slug, `${opaqueId}.jsonl`),
        claudeMsg("10:00:05", "m-opaque-claude", "claude-opus-5-5", {
          input_tokens: 10_000,
          output_tokens: 2_000,
        }),
      );

      const seenFamilies: string[] = [];
      const tracingPowers: Pick<WorldPowers, "process"> = {
        process(req) {
          const parsed: unknown = JSON.parse(req.stdin ?? "{}");
          if (typeof parsed === "object" && parsed !== null && "family" in parsed) {
            seenFamilies.push(String(parsed.family));
          }
          return runRealProcess(req);
        },
      };

      // acp-gpt6 with UUID matches CODEX_RE first, finds 0 files in codex, falls back to claude and parses tokens + USD.
      const res = collectSeatTranscriptUsage(
        {
          providerId: "acp-gpt6",
          providerThreadId: uuid,
          workspacePath: ws,
          transcriptHomes: { codex: codexHome, claude: claudeHome },
          turns: [turn("t1", "10:00:00", "10:00:10")],
        },
        tracingPowers,
      );
      expect(seenFamilies).toEqual(["codex", "claude"]);
      expect(res?.readingsByTurn.get("t1")).toEqual({
        "tokens.input": 10_000,
        "tokens.output": 2_000,
        "tokens.cacheRead": 20_000,
        "tokens.cacheWrite": 4_000,
        usd: 0.104,
      });
      expect(res?.holder).toEqual({ model: "claude-opus-5-5" });

      // Non-UUID opaque providerThreadId checks ONLY primary family (0 cross-family probes).
      const opaqueFamilies: string[] = [];
      const opaqueRes = collectSeatTranscriptUsage(
        {
          providerId: "acp-gpt6",
          providerThreadId: opaqueId,
          workspacePath: ws,
          transcriptHomes: { codex: codexHome, claude: claudeHome },
          turns: [turn("t1", "10:00:00", "10:00:10")],
        },
        {
          process(req) {
            const parsed: unknown = JSON.parse(req.stdin ?? "{}");
            if (typeof parsed === "object" && parsed !== null && "family" in parsed) {
              opaqueFamilies.push(String(parsed.family));
            }
            return runRealProcess(req);
          },
        },
      );
      expect(opaqueFamilies).toEqual(["codex"]);
      expect(opaqueRes).toBeUndefined();

      // Explicitly pinning input.family disables cross-family fallback even for UUIDs.
      const pinnedFamilies: string[] = [];
      const pinned = collectSeatTranscriptUsage(
        {
          providerId: "acp-gpt6",
          family: "codex",
          providerThreadId: uuid,
          workspacePath: ws,
          transcriptHomes: { codex: codexHome, claude: claudeHome },
          turns: [turn("t1", "10:00:00", "10:00:10")],
        },
        {
          process(req) {
            const parsed: unknown = JSON.parse(req.stdin ?? "{}");
            if (typeof parsed === "object" && parsed !== null && "family" in parsed) {
              pinnedFamilies.push(String(parsed.family));
            }
            return runRealProcess(req);
          },
        },
      );
      expect(pinnedFamilies).toEqual(["codex"]);
      expect(pinned).toBeUndefined();
    });
  });
});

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
