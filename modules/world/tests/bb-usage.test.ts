import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { RunnerError, type WorldProcessRequest, type WorldProcessResult } from "telar/spec";
import {
  MODEL_PRICING,
  TRANSCRIPT_COLLECTOR_GRANT,
  TRANSCRIPT_COLLECTOR_PY,
  attributeTranscriptUsage,
  calculateUsageUsd,
  classifyBbProviderFamily,
  collectSeatTranscriptUsage,
  isValidProviderThreadId,
  lookupModelPricing,
  normalizeModelId,
  parseAntigravityTranscript,
  parseBbCompletedTurns,
  parseBbShow,
  parseClaudeTranscript,
  parseCodexTranscript,
  type TranscriptUsageEntry,
  type UsageTokens,
} from "../index.ts";

const jsonl = (...items: readonly unknown[]): string =>
  items.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("\n");
const ts = (hms: string): string => `2026-12-02T${hms}Z`;
const turn = (id: string, s: string, e: string) => ({ id, startedAt: ts(s), endedAt: ts(e) });
const tok = (i: number, o: number, r = 0, w5 = 0, w1 = 0): UsageTokens => ({
  input: i,
  output: o,
  cacheRead: r,
  cacheWrite5m: w5,
  cacheWrite1h: w1,
});
const claudeMsg = (hms: string, id: string, model: string, usage: Record<string, unknown>) => ({
  type: "assistant",
  timestamp: ts(hms),
  message: { id, model, usage },
});
const codexCount = (hms: string, info: Record<string, unknown> | null) => ({
  type: "event_msg",
  timestamp: ts(hms),
  payload: { type: "token_count", info },
});
const cu = (input_tokens: number, output_tokens: number, cached_input_tokens = 0) => ({
  input_tokens,
  cached_input_tokens,
  output_tokens,
});
const mkEntry = (hms: string, model: string, t: UsageTokens): TranscriptUsageEntry => ({
  timestampMs: Date.parse(ts(hms)),
  model,
  tokens: {
    input: t.input,
    output: t.output,
    cacheRead: t.cacheRead ?? 0,
    cacheWrite5m: t.cacheWrite5m ?? 0,
    cacheWrite1h: t.cacheWrite1h ?? 0,
  },
});

describe("bb-pricing: normalization, published rates, and exact USD", () => {
  it("normalizes provider prefixes, date stamps, and effort suffixes while preserving -sol", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["claude-opus-5-5", "claude-opus-5-5"],
      ["anthropic/claude-opus-5-5-20261201", "claude-opus-5-5"],
      ["  Anthropic/CLAUDE-SONNET-5-5-20261115-HIGH  ", "claude-sonnet-5-5"],
      ["claude-haiku-5-5-low", "claude-haiku-5-5"],
      ["claude-fable-5-2-20261001", "claude-fable-5-2"],
      ["openai/gpt-6.2-sol", "gpt-6.2-sol"],
      ["gpt-6.2-sol-xhigh", "gpt-6.2-sol"],
      ["gpt-6.1-sol-20261101", "gpt-6.1-sol"],
      ["google/gemini-4-neon-high", "gemini-4-neon"],
      ["gemini-4-neon-medium", "gemini-4-neon"],
      ["gemini-4-neon-max", "gemini-4-neon"],
    ];
    for (const [raw, expected] of cases) expect(normalizeModelId(raw)).toBe(expected);
  });

  it("carries primary provider citations for every active model and returns undefined when unpriced", () => {
    const active = [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
      "gpt-6.2-sol",
      "gpt-6.1-sol",
      "gemini-4-neon",
    ];
    expect(Object.keys(MODEL_PRICING).toSorted()).toEqual(active.toSorted());
    const primaryUrlRe =
      /^https:\/\/(?:platform\.claude\.com|developers\.openai\.com|aistudio\.google\.com)\//;
    for (const id of active) expect(lookupModelPricing(id)?.source).toMatch(primaryUrlRe);
    expect(lookupModelPricing("unknown-model-9")).toBeUndefined();
    expect(lookupModelPricing("toString")).toBeUndefined();
    expect(calculateUsageUsd("unknown-model-9", tok(1_000, 500))).toBeUndefined();
    expect(calculateUsageUsd("claude-opus-5-5", tok(-1, 100))).toBeUndefined();
    // Models without a published cache-write rate return undefined rather than pricing writes at $0
    expect(calculateUsageUsd("gemini-4-neon-high", tok(100, 10, 0, 1_000))).toBeUndefined();
    expect(calculateUsageUsd("gpt-6.2-sol", tok(100, 10, 0, 1_000))).toBeUndefined();
  });

  it("prices all active models with 100.0% accuracy including claude-haiku-5-5 <=100K and >100K", () => {
    const cases: readonly (readonly [string, UsageTokens, number])[] = [
      ["claude-opus-5-5", tok(100_000, 20_000, 500_000, 40_000, 10_000), 1.18],
      ["claude-sonnet-5-5", tok(200_000, 50_000, 100_000, 20_000, 10_000), 1],
      ["claude-fable-5-2", tok(50_000, 10_000, 250_000, 20_000, 5_000), 1.13],
      // haiku exact 100,000 prompt (<=100K) vs 100,001 (>100K)
      ["claude-haiku-5-5", tok(40_000, 10_000, 40_000, 16_000, 4_000), 0.0122],
      ["claude-haiku-5-5", tok(40_001, 10_000, 40_000, 16_000, 4_000), 0.0610005],
      ["gpt-6.2-sol", tok(100_000, 25_000, 500_000), 0.5],
      ["gpt-6.1-sol", tok(100_000, 25_000, 500_000), 0.5],
      ["gemini-4-neon-high", tok(100_000, 20_000, 400_000), 0.66],
      ["gemini-4-neon-medium", tok(100_000, 20_000, 400_000), 0.66],
    ];
    for (const [model, tokens, expected] of cases) {
      expect(calculateUsageUsd(model, tokens)).toBe(expected);
    }
  });
});

describe("bb-transcripts: Claude, Codex, and Antigravity decoders", () => {
  it("decodes Claude JSONL with message.id dedup, 5m/1h writes, fast mode, and zero-token skip", () => {
    const entries = parseClaudeTranscript(
      jsonl(
        "not-valid-json{",
        { type: "user", timestamp: ts("10:00:00"), message: { role: "user" } },
        claudeMsg("10:00:01", "m-syn", "<synthetic>", { input_tokens: 0, output_tokens: 0 }),
        claudeMsg("10:00:02.100", "m1", "claude-opus-5-5", {
          input_tokens: 10_000,
          output_tokens: 5,
          cache_read_input_tokens: 50_000,
        }),
        claudeMsg("10:00:04.500", "m1", "claude-opus-5-5", {
          input_tokens: 10_000,
          output_tokens: 2_000,
          cache_read_input_tokens: 50_000,
          cache_creation_input_tokens: 15_000,
          cache_creation: { ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 5_000 },
        }),
        claudeMsg("10:00:08.000", "m2", "claude-sonnet-5-5-20261101", {
          input_tokens: 20_000,
          output_tokens: 5_000,
          cache_creation_input_tokens: 8_000,
        }),
      ),
    );
    expect(entries).toHaveLength(2);
    const [e0, e1] = entries;
    if (e0 === undefined || e1 === undefined) throw new Error("expected 2 entries");
    expect(e0.tokens).toEqual(tok(10_000, 2_000, 50_000, 10_000, 5_000));
    expect(calculateUsageUsd(e0.model, e0.tokens)).toBe(0.18);
    expect(calculateUsageUsd(e1.model, e1.tokens)).toBe(0.11);

    // Fast-mode usage.speed flows through attribution at 2x published rates; unsupported modes omit usd
    const fastAttr = attributeTranscriptUsage(
      [turn("t-fast", "10:00:00", "10:00:10"), turn("t-unsup", "10:01:00", "10:01:10")],
      parseClaudeTranscript(
        jsonl(
          claudeMsg("10:00:05", "mf", "claude-opus-5-5", {
            input_tokens: 100_000,
            output_tokens: 20_000,
            speed: "fast",
          }),
          claudeMsg("10:01:05", "mu", "claude-sonnet-5-5", {
            input_tokens: 10_000,
            output_tokens: 1_000,
            speed: "fast",
          }),
        ),
      ),
    );
    expect(fastAttr.readingsByTurn.get("t-fast")).toEqual({
      "tokens.input": 100_000,
      "tokens.output": 20_000,
      usd: 1.6,
    });
    expect(fastAttr.readingsByTurn.get("t-unsup")).toEqual({
      "tokens.input": 10_000,
      "tokens.output": 1_000,
    });
    expect(
      calculateUsageUsd("claude-opus-5-5", tok(100_000, 20_000, 500_000, 40_000, 10_000), {
        speed: "fast",
      }),
    ).toBe(2.36);
    expect(
      calculateUsageUsd("claude-opus-5-5", tok(1_000, 100), { speed: "priority" }),
    ).toBeUndefined();
  });

  it("decodes Codex JSONL with deltas, dedup, reset, last-only resume, and model-less baseline", () => {
    const entries = parseCodexTranscript(
      jsonl(
        "{corrupt",
        { type: "session_meta", timestamp: ts("10:00:00"), payload: { model: "gpt-6.1-sol" } },
        codexCount("10:00:01", null),
        codexCount("10:00:03", { total_token_usage: cu(20_000, 1_000, 15_000) }),
        codexCount("10:00:04", { total_token_usage: cu(20_000, 1_000, 15_000) }),
        {
          type: "turn_context",
          timestamp: ts("10:00:05"),
          payload: { collaboration_mode: { settings: { model: "gpt-6.2-sol" } } },
        },
        codexCount("10:00:08", { total_token_usage: cu(50_000, 3_000, 35_000) }),
        { type: "turn_context", timestamp: ts("10:00:10"), payload: { model: "gpt-6.2-sol" } },
        codexCount("10:00:12", {
          total_token_usage: cu(12_000, 500, 8_000),
          last_token_usage: cu(6_000, 500, 4_000),
        }),
      ),
    );
    expect(entries).toHaveLength(3);
    const [e0, e1, e2] = entries;
    if (e0 === undefined || e1 === undefined || e2 === undefined) throw new Error("expected 3");
    expect(e0).toMatchObject({ model: "gpt-6.1-sol", tokens: tok(5_000, 1_000, 15_000) });
    expect(e1).toMatchObject({ model: "gpt-6.2-sol", tokens: tok(10_000, 2_000, 20_000) });
    expect(e2).toMatchObject({ model: "gpt-6.2-sol", tokens: tok(2_000, 500, 4_000) });
    expect(calculateUsageUsd(e0.model, e0.tokens)).toBe(0.0215);
    expect(calculateUsageUsd(e1.model, e1.tokens)).toBe(0.042);
    expect(calculateUsageUsd(e2.model, e2.tokens)).toBe(0.0094);

    // Reconciles last_token_usage-only row when cumulative total_token_usage resumes
    const resumedAttr = attributeTranscriptUsage(
      [turn("t-resume", "10:00:00", "10:00:10")],
      parseCodexTranscript(
        jsonl(
          { type: "session_meta", timestamp: ts("10:00:00"), payload: { model: "gpt-6.2-sol" } },
          codexCount("10:00:02", { last_token_usage: cu(100, 10) }),
          codexCount("10:00:04", { total_token_usage: cu(200, 20) }),
        ),
      ),
    );
    expect(resumedAttr.readingsByTurn.get("t-resume")).toEqual({
      "tokens.input": 200,
      "tokens.output": 20,
      usd: 0.0006,
    });

    // Advances cumulative baseline on model-less rows so prior tokens do not leak into next turn
    const lateAttr = attributeTranscriptUsage(
      [turn("t-late", "10:00:10", "10:00:20")],
      parseCodexTranscript(
        jsonl(
          codexCount("10:00:02", { total_token_usage: cu(20_000, 1_000) }),
          { type: "turn_context", timestamp: ts("10:00:10"), payload: { model: "gpt-6.2-sol" } },
          codexCount("10:00:12", { total_token_usage: cu(25_000, 1_100) }),
        ),
      ),
    );
    expect(lateAttr.readingsByTurn.get("t-late")).toEqual({
      "tokens.input": 5_000,
      "tokens.output": 100,
      usd: 0.011,
    });
  });

  it("decodes Antigravity PLANNER_RESPONSE steps and omits usd on unpriced Gemini cache writes", () => {
    const entries = parseAntigravityTranscript(
      jsonl(
        "bad-line",
        { type: "TOOL_CALL", created_at: ts("10:00:01") },
        {
          type: "PLANNER_RESPONSE",
          created_at: ts("10:00:05.000"),
          model: "gemini-4-neon-high",
          input_tokens: 20_000,
          cache_read_tokens: 100_000,
          output_tokens: 4_000,
        },
        {
          type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
          metadata: { created_at: ts("10:00:10.000") },
          planner_response: {
            model: "gemini-4-neon-medium",
            usage: { input_tokens: 10_000, cache_read_tokens: 200_000, output_tokens: 2_000 },
          },
        },
        {
          type: "PLANNER_RESPONSE",
          created_at: ts("10:00:15.000"),
          model: "claude-opus-5-5",
          input_tokens: 5_000,
          cache_read_tokens: 50_000,
          output_tokens: 1_000,
          cache_write_tokens: 10_000,
        },
      ),
    );
    expect(entries).toHaveLength(3);
    const [e0, e1, e2] = entries;
    if (e0 === undefined || e1 === undefined || e2 === undefined) throw new Error("expected 3");
    expect(calculateUsageUsd(e0.model, e0.tokens)).toBe(0.135);
    expect(calculateUsageUsd(e1.model, e1.tokens)).toBe(0.09);
    expect(calculateUsageUsd(e2.model, e2.tokens)).toBe(0.1);

    const unpricedAttr = attributeTranscriptUsage(
      [turn("t-gem", "10:00:00", "10:00:10")],
      parseAntigravityTranscript(
        jsonl({
          type: "PLANNER_RESPONSE",
          created_at: ts("10:00:05.000"),
          model: "gemini-4-neon-high",
          input_tokens: 100,
          output_tokens: 10,
          cache_write_tokens: 1_000,
        }),
      ),
    );
    expect(unpricedAttr.readingsByTurn.get("t-gem")).toEqual({
      "tokens.input": 100,
      "tokens.output": 10,
      "tokens.cacheWrite": 1_000,
    });
    expect(unpricedAttr.readingsByTurn.get("t-gem")?.["usd"]).toBeUndefined();
  });
});

describe("bb-transcripts: attributeTranscriptUsage", () => {
  it("sorts turns, applies +-2s skew, midpoint-splits overlaps, ignores out-of-window, and sets holder", () => {
    const turns = [
      turn("t2", "10:00:21.000", "10:00:30.000"),
      turn("t1", "10:00:10.000", "10:00:20.000"),
    ];
    const result = attributeTranscriptUsage(turns, [
      mkEntry("10:00:05.000", "gpt-6.2-sol", tok(9_999, 999)),
      mkEntry("10:00:08.500", "gpt-6.2-sol", tok(10_000, 1_000)),
      mkEntry("10:00:20.499", "gpt-6.2-sol", tok(5_000, 500)),
      mkEntry("10:00:20.500", "gpt-6.2-sol", tok(20_000, 2_000, 10_000)),
      mkEntry("10:00:35.000", "gpt-6.2-sol", tok(8_888, 888)),
    ]);
    expect(result.holder).toEqual({ model: "gpt-6.2-sol" });
    expect(result.readingsByTurn.get("t1")).toEqual({
      "tokens.input": 15_000,
      "tokens.output": 1_500,
      usd: 0.045,
    });
    expect(result.readingsByTurn.get("t2")).toEqual({
      "tokens.input": 20_000,
      "tokens.output": 2_000,
      "tokens.cacheRead": 10_000,
      usd: 0.061,
    });
    expect(attributeTranscriptUsage(turns, []).holder).toBeUndefined();
  });

  it("prices per-call haiku-5-5 tiering and mixed models before summing, and omits usd on unknown models", () => {
    const turns = [
      turn("t-haiku", "10:00:00.000", "10:00:10.000"),
      turn("t-mixed", "10:01:00.000", "10:01:10.000"),
      turn("t-unk", "10:02:00.000", "10:02:10.000"),
    ];
    const result = attributeTranscriptUsage(turns, [
      mkEntry("10:00:02.000", "claude-haiku-5-5", tok(60_000, 1_000)),
      mkEntry("10:00:06.000", "claude-haiku-5-5", tok(60_000, 1_000)),
      mkEntry("10:01:02.000", "claude-haiku-5-5", tok(110_000, 2_000)),
      mkEntry("10:01:06.000", "claude-fable-5-2", tok(10_000, 1_000)),
      mkEntry("10:02:02.000", "claude-sonnet-5-5", tok(2_000, 500)),
      mkEntry("10:02:04.000", "custom-local-model", tok(5_000, 1_000)),
    ]);
    expect(result.readingsByTurn.get("t-haiku")).toEqual({
      "tokens.input": 120_000,
      "tokens.output": 2_000,
      usd: 0.013,
    });
    expect(result.readingsByTurn.get("t-mixed")).toEqual({
      "tokens.input": 120_000,
      "tokens.output": 3_000,
      usd: 0.18,
    });
    expect(result.readingsByTurn.get("t-unk")).toEqual({
      "tokens.input": 7_000,
      "tokens.output": 1_500,
    });
    expect(result.readingsByTurn.get("t-unk")?.["usd"]).toBeUndefined();
    expect(result.holder).toEqual({ model: "custom-local-model" });
  });
});

const writeJsonl = (file: string, ...items: readonly unknown[]): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jsonl(...items));
};

const procRes = (r: Partial<WorldProcessResult> = {}): WorldProcessResult => ({
  exitCode: 0,
  stdout: "",
  stderr: "",
  startedAt: ts("10:00:00"),
  endedAt: ts("10:00:00"),
  ...r,
});

function runRealProcess(req: WorldProcessRequest): WorldProcessResult {
  const res = spawnSync(req.executable, [...(req.args ?? [])], {
    input: req.stdin ?? "",
    encoding: "utf8",
  });
  return procRes({ exitCode: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" });
}

function withTempBox<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "guild-transcript-collect-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const mkShowReply = (thread: Record<string, unknown>, envPath?: string | null): string =>
  JSON.stringify({
    thread: { id: "thr_1", providerId: "acp-gpt6", updatedAt: 1_796_042_070_939, ...thread },
    ...(envPath !== undefined ? { environment: { id: "env_1", path: envPath } } : {}),
  });

const collectReal = (
  providerId: string,
  providerThreadId: string,
  transcriptHome: string,
  workspacePath?: string,
) =>
  collectSeatTranscriptUsage(
    {
      providerId,
      providerThreadId,
      transcriptHome,
      turns: [turn("t1", "10:00:00.000", "10:00:10.000")],
      ...(workspacePath !== undefined ? { workspacePath } : {}),
    },
    { process: runRealProcess },
  );

const logEv = (
  seq: number,
  type: string,
  data?: Record<string, unknown>,
  turnId?: string,
  hms?: string,
) => ({
  seq,
  type,
  ...(turnId !== undefined ? { scope: { turnId } } : {}),
  ...(hms !== undefined ? { createdAt: ts(hms) } : {}),
  ...(data !== undefined ? { data } : {}),
});

const rd = (i: number, o: number, cr?: number, cw?: number, usd?: number) => ({
  "tokens.input": i,
  "tokens.output": o,
  ...(cr !== undefined ? { "tokens.cacheRead": cr } : {}),
  ...(cw !== undefined ? { "tokens.cacheWrite": cw } : {}),
  ...(usd !== undefined ? { usd } : {}),
});

const agyRec = (input_tokens: number, output_tokens: number, cache_read_tokens = 0) => ({
  type: "PLANNER_RESPONSE",
  created_at: ts("10:00:05"),
  model: "gemini-4-neon-high",
  input_tokens,
  output_tokens,
  ...(cache_read_tokens > 0 ? { cache_read_tokens } : {}),
});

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
    for (const bad of [
      undefined,
      "",
      ...".,..,../escape,a/b,a\\b,a b".split(","),
      "id\u0000x",
      "id\n",
    ]) {
      expect(isValidProviderThreadId(bad)).toBe(false);
    }
    expect(TRANSCRIPT_COLLECTOR_GRANT.executable).toBe("python3");
    expect(TRANSCRIPT_COLLECTOR_GRANT.args).toEqual(["-c", TRANSCRIPT_COLLECTOR_PY]);
    expect(Object.isFrozen(TRANSCRIPT_COLLECTOR_GRANT)).toBe(true);
  });

  it("collects only target-seat fixture transcripts across Claude, Codex (acp-gpt6), and Antigravity", () => {
    withTempBox((box) => {
      const claudeHome = join(box, "claude-home");
      const ws = join(box, "ws", "repo_one");
      mkdirSync(ws, { recursive: true });
      const projDir = join(claudeHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      const u1 = { input_tokens: 10_000, output_tokens: 2_000 };
      const u2 = { input_tokens: 5_000, output_tokens: 1_000 };
      const uOther = { input_tokens: 999_999, output_tokens: 99_999 };
      writeJsonl(
        join(projDir, "sess-target.jsonl"),
        claudeMsg("10:00:02", "m1", "claude-opus-5-5", u1),
      );
      writeJsonl(
        join(projDir, "sess-target", "subagents", "a1.jsonl"),
        claudeMsg("10:00:05", "m2", "claude-opus-5-5", u2),
      );
      writeJsonl(
        join(projDir, "sess-other.jsonl"),
        claudeMsg("10:00:03", "m3", "claude-opus-5-5", uOther),
      );
      writeJsonl(
        join(projDir, "sess-other", "subagents", "a2.jsonl"),
        claudeMsg("10:00:04", "m4", "claude-opus-5-5", uOther),
      );
      const wsAlias = join(box, "ws-link");
      symlinkSync(ws, wsAlias);
      for (const wp of [ws, wsAlias, undefined]) {
        const res = collectReal("claude-code", "sess-target", claudeHome, wp);
        expect(res?.holder).toEqual({ model: "claude-opus-5-5" });
        expect(res?.readingsByTurn.get("t1")).toEqual(
          rd(15_000, 3_000, undefined, undefined, 0.12),
        );
      }

      const codexHome = join(box, "codex-home");
      const codexDay = join(codexHome, "sessions", "2026", "12", "02");
      const meta = {
        type: "session_meta",
        timestamp: ts("10:00:00"),
        payload: { model: "gpt-6.2-sol" },
      };
      writeJsonl(
        join(codexDay, "rollout-2026-12-02-tid-codex-1.jsonl"),
        meta,
        codexCount("10:00:04", { total_token_usage: cu(20_000, 2_000, 10_000) }),
      );
      writeJsonl(
        join(codexDay, "rollout-2026-12-02-tid-other.jsonl"),
        meta,
        codexCount("10:00:04", { total_token_usage: cu(999_999, 99_999, 0) }),
      );
      const codexRes = collectReal("acp-gpt6", "tid-codex-1", codexHome);
      expect(codexRes?.holder).toEqual({ model: "gpt-6.2-sol" });
      expect(codexRes?.readingsByTurn.get("t1")).toEqual(
        rd(10_000, 2_000, 10_000, undefined, 0.041),
      );

      const agyHome = join(box, "agy-home");
      const agyLog = (id: string) =>
        join(agyHome, "brain", id, ".system_generated", "logs", "transcript.jsonl");
      writeJsonl(agyLog("conv-agy-1"), agyRec(10_000, 2_000, 100_000));
      writeJsonl(agyLog("conv-other"), agyRec(500_000, 50_000));
      const agyRes = collectReal("acp-antigravity", "conv-agy-1", agyHome);
      expect(agyRes?.holder).toEqual({ model: "gemini-4-neon-high" });
      expect(agyRes?.readingsByTurn.get("t1")).toEqual(
        rd(10_000, 2_000, 100_000, undefined, 0.075),
      );
    });
  });

  it("rejects symlink escapes and path traversal across all three families", () => {
    withTempBox((box) => {
      const outside = join(box, "outside");
      const secClaude = join(outside, "secret.jsonl");
      const secCodex = join(outside, "rollout-escape-id.jsonl");
      writeJsonl(
        secClaude,
        claudeMsg("10:00:02", "ms", "claude-opus-5-5", {
          input_tokens: 12_345,
          output_tokens: 1_234,
        }),
      );
      writeJsonl(
        secCodex,
        { type: "session_meta", timestamp: ts("10:00:00"), payload: { model: "gpt-6.2-sol" } },
        codexCount("10:00:04", { total_token_usage: cu(12_345, 1_234, 0) }),
      );

      const claudeHome = join(box, "claude-sec");
      const cSub = join(claudeHome, "projects", "-srv-ws", "escape-id", "subagents");
      mkdirSync(cSub, { recursive: true });
      symlinkSync(secClaude, join(claudeHome, "projects", "-srv-ws", "escape-id.jsonl"));
      symlinkSync(secClaude, join(cSub, "sub-escape.jsonl"));
      symlinkSync(outside, join(claudeHome, "projects", "-srv-dir-escape"));
      expect(collectReal("claude-code", "escape-id", claudeHome, "/srv/ws")).toBeUndefined();

      const codexHome = join(box, "codex-sec");
      const codexDir = join(codexHome, "sessions", "2026");
      mkdirSync(codexDir, { recursive: true });
      symlinkSync(secCodex, join(codexDir, "rollout-escape-id.jsonl"));
      symlinkSync(outside, join(codexDir, "linked-outside"));
      expect(collectReal("acp-gpt6", "escape-id", codexHome)).toBeUndefined();

      const agyHome = join(box, "agy-sec");
      const agyLogs = join(agyHome, "brain", "agy-esc", ".system_generated", "logs");
      mkdirSync(agyLogs, { recursive: true });
      symlinkSync(secClaude, join(agyLogs, "transcript.jsonl"));
      symlinkSync(outside, join(agyHome, "brain", "agy-dir-esc"));
      expect(collectReal("acp-antigravity", "agy-esc", agyHome)).toBeUndefined();

      for (const badId of ["..", "../outside/secret", "a/b", "a\\b", "id\u0000x", "id\n"]) {
        const res = runRealProcess({
          executable: TRANSCRIPT_COLLECTOR_GRANT.executable,
          args: TRANSCRIPT_COLLECTOR_GRANT.args,
          stdin: JSON.stringify({
            family: "claude",
            providerThreadId: badId,
            transcriptHome: claudeHome,
          }),
        });
        expect(res.exitCode).toBe(0);
        expect(JSON.parse(res.stdout)).toEqual({ files: [] });
      }
    });
  });

  it("enforces exact process grant and fails soft on process errors, bad JSON, or empty files", () => {
    const calls: WorldProcessRequest[] = [];
    const base = {
      providerId: "acp-gpt6",
      providerThreadId: "tid-1",
      turns: [turn("t1", "10:00:00.000", "10:00:10.000")],
    };
    for (const reply of [
      { exitCode: 1, stdout: "{}" },
      { stdout: "not-json{" },
      { stdout: JSON.stringify({ files: [] }) },
    ]) {
      expect(
        collectSeatTranscriptUsage(base, {
          process: (req) => {
            calls.push(req);
            return procRes(reply);
          },
        }),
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
    for (const c of calls) {
      expect(c.executable).toBe(TRANSCRIPT_COLLECTOR_GRANT.executable);
      expect(c.args).toEqual(TRANSCRIPT_COLLECTOR_GRANT.args);
    }
    let spawned = 0;
    const countProc = () => {
      spawned += 1;
      return procRes({ stdout: "{}" });
    };
    for (const bad of [{ providerId: "unknown" }, { providerThreadId: "../bad" }, { turns: [] }]) {
      expect(
        collectSeatTranscriptUsage({ ...base, ...bad }, { process: countProc }),
      ).toBeUndefined();
    }
    expect(spawned).toBe(0);
  });
});

describe("bb-cli: parseBbShow workspacePath", () => {
  it("extracts environment.path across working, idle, and ended states and preserves errors", () => {
    expect(parseBbShow(mkShowReply({ status: "active" }, "/srv/w1"), "fb")).toEqual({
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
    ] as const) {
      expect(parseBbShow(mkShowReply(thread, ws), "fb")).toMatchObject({
        state,
        workspacePath: ws,
      });
    }
    expect(parseBbShow(mkShowReply({ status: "idle" }), "fb").workspacePath).toBeUndefined();
    expect(parseBbShow(mkShowReply({ status: "idle" }, ""), "fb").workspacePath).toBeUndefined();
    expect(() => parseBbShow("{bad", "fb")).toThrowError(RunnerError);
    expect(() => parseBbShow("{bad", "fb")).toThrowError(/^bb thread show returned invalid JSON:/);
    expect(() => parseBbShow("[]", "fb")).toThrowError(
      "bb thread show did not return a JSON object",
    );
    expect(() => parseBbShow(mkShowReply({ status: "mystery" }, "/srv/ws"), "fb")).toThrowError(
      "bb thread show returned unexpected status: mystery",
    );
  });
});

describe("bb-log: thread metadata and forward-compatible native per-turn usage", () => {
  it("extracts providerThreadId, transcriptHome, executionModel, and multi-shape native usage", () => {
    const t1Usage = {
      inputTokens: 10_000,
      outputTokens: 2_000,
      cacheReadTokens: 5_000,
      cacheWriteTokens: 1_000,
      costUsd: 0.045,
      model: "claude-opus-5-5",
      speed: "fast",
      account: "acct-a",
      runtime: "cli",
    };
    const t2Usage = {
      input_tokens: 4_000,
      output_tokens: 500,
      cache_read_input_tokens: 1_000,
      cache_creation_input_tokens: 200,
      cost: { amount: 0.012, currency: "USD" },
      model_id: "claude-sonnet-5-5",
    };
    const t3Usage = {
      tokens: { input: 3_000, output: 600, cacheWrite5m: 300, cacheWrite1h: 200 },
      model: "gpt-6.2-sol",
      cost: { amount: 99, currency: "EUR" },
    };
    const envEntries = [
      { name: "PATH", value: "/usr/bin" },
      { name: "CODEX_HOME", value: "/srv/codex-home" },
    ];
    const t3Done = { readings: { "tokens.cacheRead": 700, usd: 0.015 } };
    const res = parseBbCompletedTurns(
      JSON.stringify({
        events: [
          logEv(1, "thread/identity", { providerThreadId: "pt-thread-1" }),
          logEv(2, "provider.env-resolved", { entries: envEntries }),
          logEv(3, "client/turn/requested", { execution: { model: "gpt-6.2-sol" } }),
          logEv(4, "turn/started", undefined, "t1", "10:00:00"),
          logEv(5, "turn/completed", { usage: t1Usage }, "t1", "10:00:05"),
          logEv(6, "turn/started", undefined, "t2", "10:01:00"),
          logEv(7, "turn/completed", { turnUsage: t2Usage }, "t2", "10:01:05"),
          logEv(8, "turn/started", undefined, "t3", "10:02:00"),
          logEv(9, "turn/usage", t3Usage, "t3"),
          logEv(10, "turn/completed", t3Done, "t3", "10:02:08"),
        ],
      }),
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

    const envMapRes = parseBbCompletedTurns(
      JSON.stringify([
        logEv(1, "turn/started", { sessionId: "sid-4" }, "t4", "10:03:00"),
        logEv(2, "provider.env-resolved", { env: { CLAUDE_CONFIG_DIR: "/srv/claude-cfg" } }),
        logEv(3, "turn/completed", undefined, "t4", "10:03:02"),
      ]),
    );
    expect([
      envMapRes.providerThreadId,
      envMapRes.transcriptHome,
      envMapRes.turns[0]?.nativeUsage,
    ]).toEqual(["sid-4", "/srv/claude-cfg", undefined]);
  });
});
