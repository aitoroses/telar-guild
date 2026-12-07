import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeFiles,
  fakeRead,
  type RunnerWork,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  MODEL_PRICING,
  TRANSCRIPT_COLLECTOR_GRANT,
  TRANSCRIPT_COLLECTOR_PY,
  attributeTranscriptUsage,
  bbRunner,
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
  resolveTranscriptHome,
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
const linkFile = (target: string, dest: string): void => {
  mkdirSync(dirname(dest), { recursive: true });
  symlinkSync(target, dest);
};
const procRes = (r: Partial<WorldProcessResult> = {}): WorldProcessResult => ({
  exitCode: 0,
  stdout: "",
  stderr: "",
  startedAt: ts("10:00:00"),
  endedAt: ts("10:00:00"),
  ...r,
});
const runRealProcess = (req: WorldProcessRequest): WorldProcessResult => {
  const res = spawnSync(req.executable, [...(req.args ?? [])], {
    input: req.stdin ?? "",
    encoding: "utf8",
  });
  return procRes({ exitCode: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" });
};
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
const showReply = (t: Record<string, unknown>, p?: string | null) =>
  parseBbShow(mkShowReply(t, p), "fb");
const collectReal = (
  providerId: string,
  providerThreadId: string,
  transcriptHome?: string,
  workspacePath?: string,
  transcriptHomes?: Readonly<Partial<Record<"claude" | "codex" | "antigravity", string>>>,
) =>
  collectSeatTranscriptUsage(
    {
      providerId,
      providerThreadId,
      turns: [turn("t1", "10:00:00", "10:00:10")],
      transcriptHome,
      transcriptHomes,
      workspacePath,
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
const pLog = (events: unknown, afterSeq?: number) =>
  parseBbCompletedTurns(JSON.stringify(events), undefined, afterSeq);
const codexMeta = (id?: string) => ({
  type: "session_meta",
  timestamp: ts("10:00:00"),
  payload: { model: "gpt-6.2-sol", ...(id !== undefined ? { id } : {}) },
});
const agyEv = (input_tokens: number, output_tokens: number, cache_read_tokens?: number) => ({
  type: "PLANNER_RESPONSE",
  created_at: ts("10:00:05"),
  model: "gemini-4-neon-high",
  input_tokens,
  output_tokens,
  ...(cache_read_tokens !== undefined ? { cache_read_tokens } : {}),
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
    const idEv = (seq: number, d: Record<string, unknown> = { providerThreadId: "pt-1" }) =>
      logEv(seq, "thread/identity", d);
    const sEv = (seq: number) =>
      logEv(seq, "turn/started", { sessionId: "rt-fallback" }, "t5", "10:03:00");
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

function makePollHarness(
  threadId: string,
  providerId: string,
  workspacePath?: string,
  initialHolder?: Readonly<Record<string, string>>,
) {
  let holder: Record<string, string> = {
    runner: "bb",
    thread: threadId,
    ...initialHolder,
  };
  let pyCalls = 0;
  return {
    pyCount: () => pyCalls,
    poll: (updatedAt: number, events: readonly { readonly seq: number }[]) => {
      const seat = {
        id: `s-${threadId}`,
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
          if (req.executable === "python3") return ((pyCalls += 1), runRealProcess(req));
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return procRes({
              stdout: mkShowReply(
                { id: threadId, status: "idle", providerId, updatedAt },
                workspacePath,
              ),
            });
          }
          if (group === "thread" && sub === "log") {
            const idx = req.args?.indexOf("--after-seq") ?? -1;
            const after = idx >= 0 ? Number(req.args?.[idx + 1]) : undefined;
            const filtered = after !== undefined ? events.filter((e) => e.seq > after) : events;
            return procRes({ stdout: JSON.stringify({ events: filtered }) });
          }
          return procRes({ stdout: "{}" });
        },
      };
      const rep = bbRunner.poll({ ref: threadId, options: {} }, powers);
      for (const [k, v] of Object.entries(rep.holder ?? {}))
        if (v !== undefined) holder = { ...holder, [k]: v };
      return rep;
    },
  };
}

const cOpus = (hms: string, id: string, input_tokens = 10_000, output_tokens = 2_000) =>
  claudeMsg(hms, id, "claude-opus-5-5", { input_tokens, output_tokens });
const ctxCost = (seq: number, tid: string, hms: string, amount: number) =>
  logEv(
    seq,
    "thread/contextWindowUsage/updated",
    { contextWindowUsage: { cost: { amount, currency: "USD" } } },
    tid,
    hms,
  );
const idHdr = (providerThreadId: string, env: Record<string, string>) => [
  logEv(1, "thread/identity", { providerThreadId }),
  logEv(2, "provider.env-resolved", { env }),
];
const pollOne = (
  h: ReturnType<typeof makePollHarness>,
  providerThreadId: string,
  env: Record<string, string>,
  tid: string,
) =>
  h.poll(100, [
    ...idHdr(providerThreadId, env),
    logEv(3, "turn/started", undefined, tid, "10:00:00"),
    logEv(4, "turn/completed", undefined, tid, "10:00:10"),
  ]);

describe("bbRunner.poll end-to-end: native-first, real transcript fallback, and late turn/usage", () => {
  it("short-circuits on complete native usage, merges partial native cleanly, and reconciles late turn/usage per measure", () => {
    withTempBox((box) => {
      const [cHome, ws] = [join(box, "claude"), join(box, "ws")];
      mkdirSync(ws, { recursive: true });
      const proj = join(cHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      writeJsonl(
        join(proj, "sess-mix.jsonl"),
        cOpus("10:00:05", "m1"),
        cOpus("10:01:05", "m2"),
        cOpus("10:02:05", "m3"),
      );
      const hdr = idHdr("sess-mix", { CLAUDE_CONFIG_DIR: cHome });

      // 1) Complete native usage short-circuits python3 collector (0 spawns)
      const hNat = makePollHarness("thread-nat", "acp-claude-primary", ws);
      const natU = {
        inputTokens: 9_000,
        outputTokens: 1_500,
        costUsd: 0.066,
        model: "claude-sonnet-5-5",
        account: "acct-nat",
      };
      const rNat = hNat.poll(100, [
        ...hdr,
        logEv(3, "turn/started", undefined, "t1", "10:00:00"),
        logEv(4, "turn/completed", { usage: natU }, "t1", "10:00:10"),
      ]);
      expect(hNat.pyCount()).toBe(0);
      expect(rNat.work?.[0]?.evidence?.readings).toEqual(
        rd(9_000, 1_500, undefined, undefined, 0.066),
      );
      expect(rNat.holder).toMatchObject({ model: "claude-sonnet-5-5", account: "acct-nat" });

      // 2) Partial native tokens + native-only contextWindowUsage merge cleanly without double USD.
      // t3's snapshot also covers t2, which closed no snapshot, so t3 keeps its transcript usd.
      const hPart = makePollHarness("thread-part", "acp-claude-primary", ws);
      const rPart = hPart.poll(100, [
        ...hdr,
        logEv(3, "turn/started", undefined, "t2", "10:01:00"),
        logEv(4, "turn/usage", { inputTokens: 12_345 }, "t2", "10:01:05"),
        logEv(5, "turn/completed", undefined, "t2", "10:01:10"),
        logEv(6, "turn/started", undefined, "t3", "10:02:00"),
        ctxCost(7, "t3", "10:02:05", 0.05),
        logEv(8, "turn/completed", undefined, "t3", "10:02:10"),
      ]);
      expect(hPart.pyCount()).toBe(1);
      expect(rPart.work?.map((w) => w.evidence?.readings)).toEqual([
        rd(12_345, 2_000, undefined, undefined, 0.08),
        rd(10_000, 2_000, undefined, undefined, 0.08),
      ]);

      // 3) Late turn/usage across polls reconciles per measure (no double USD or tokens)
      const hLate = makePollHarness("thread-late", "acp-claude-primary");
      const evs = [
        logEv(1, "turn/started", undefined, "t-late", "10:04:00"),
        ctxCost(2, "t-late", "10:04:03", 0.1),
        logEv(3, "turn/completed", undefined, "t-late", "10:04:05"),
      ];
      expect(hLate.poll(100, evs).work?.[0]?.evidence?.readings).toEqual({ usd: 0.1 });
      const u1 = { inputTokens: 800, outputTokens: 120, costUsd: 0.15, model: "claude-opus-5-5" };
      evs.push(
        logEv(4, "turn/usage", u1, "t-late", "10:04:06"),
        ctxCost(5, "t-late", "10:04:07", 0.15),
      );
      const p2 = hLate.poll(200, evs);
      expect([p2.holder?.["model"], p2.work]).toEqual([
        "claude-opus-5-5",
        [
          {
            id: "t-late:cost:usage:4",
            startedAt: ts("10:04:00.000"),
            endedAt: ts("10:04:05.000"),
            evidence: { readings: rd(800, 120, undefined, undefined, 0.05), readingsScope: "turn" },
          },
        ],
      ]);
      const u2 = { inputTokens: 800, outputTokens: 120, cacheReadTokens: 400, costUsd: 0.2 };
      evs.push(logEv(6, "turn/usage", u2, "t-late", "10:04:08"));
      expect(hLate.poll(300, evs).work).toEqual([
        {
          id: "t-late:cost:usage:6",
          startedAt: ts("10:04:00.000"),
          endedAt: ts("10:04:05.000"),
          evidence: { readings: { "tokens.cacheRead": 400 }, readingsScope: "turn" },
        },
      ]);
    });
  });

  it("works end-to-end through bbRunner.poll for acp-claude-primary, acp-gpt6, acp-antigravity, overlapping ids, and symlink escapes", () => {
    withTempBox((box) => {
      const [cHome, xHome, aHome, outside] = [
        join(box, "c"),
        join(box, "x"),
        join(box, "a"),
        join(box, "outside"),
      ];
      const ws = join(box, "ws", "app");
      mkdirSync(ws, { recursive: true });
      const cProj = join(cHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      writeJsonl(
        join(cProj, "claude-1.jsonl"),
        cOpus("10:00:05", "c1", 10_000, 2_000),
        cOpus("10:01:05", "c2", 5_000, 1_000),
      );
      writeJsonl(
        join(cProj, "claude-1/subagents/s1.jsonl"),
        cOpus("10:00:06", "cs1", 5_000, 1_000),
      );

      // Multi-poll acp-claude-primary persists providerThreadId + transcriptHomes across --after-seq
      const hClaude = makePollHarness("thread-c", "acp-claude-primary", ws);
      const cEvs = [
        ...idHdr("claude-1", { CLAUDE_CONFIG_DIR: cHome }),
        logEv(3, "turn/started", undefined, "tc1", "10:00:00"),
        logEv(4, "turn/completed", undefined, "tc1", "10:00:10"),
      ];
      const c1 = hClaude.poll(100, cEvs);
      expect([c1.holder?.["model"], c1.work?.[0]?.evidence?.readings]).toEqual([
        "claude-opus-5-5",
        rd(15_000, 3_000, undefined, undefined, 0.12),
      ]);
      cEvs.push(
        logEv(5, "turn/started", undefined, "tc2", "10:01:00"),
        logEv(6, "turn/completed", undefined, "tc2", "10:01:10"),
      );
      expect(hClaude.poll(200, cEvs).work?.[0]?.evidence?.readings).toEqual(
        rd(5_000, 1_000, undefined, undefined, 0.04),
      );

      // acp-gpt6 with overlapping hyphenated IDs (`foo-bar` vs `bar`) + mismatched session_meta
      const xDay = join(xHome, "sessions/2026/12/02");
      const xGood = codexCount("10:00:04", { total_token_usage: cu(20_000, 2_000, 10_000) });
      const xBad = codexCount("10:00:04", { total_token_usage: cu(999_999, 99_999, 0) });
      writeJsonl(
        join(xDay, "rollout-2026-12-02T10-00-00-foo-bar.jsonl"),
        codexMeta("foo-bar"),
        xBad,
      );
      writeJsonl(join(xDay, "rollout-2026-12-02T10-00-01-bar.jsonl"), codexMeta("foo-bar"), xBad);
      writeJsonl(join(xDay, "rollout-2026-12-02T10-00-02-bar.jsonl"), codexMeta("bar"), xGood);
      const xRep = pollOne(
        makePollHarness("thread-x", "acp-gpt6"),
        "bar",
        { CODEX_HOME: xHome },
        "tx1",
      );
      expect([xRep.holder?.["model"], xRep.work?.[0]?.evidence?.readings]).toEqual([
        "gpt-6.2-sol",
        rd(10_000, 2_000, 10_000, undefined, 0.041),
      ]);

      // acp-antigravity + offset/microsecond ISO timestamps
      writeJsonl(join(aHome, "brain/agy-1/.system_generated/logs/transcript.jsonl"), {
        ...agyEv(10_000, 2_000, 100_000),
        created_at: "2026-12-02T11:00:05.123456+01:00",
      });
      const aRep = pollOne(
        makePollHarness("thread-a", "acp-antigravity"),
        "agy-1",
        { ANTIGRAVITY_HOME: aHome },
        "ta1",
      );
      expect([aRep.holder?.["model"], aRep.work?.[0]?.evidence?.readings]).toEqual([
        "gemini-4-neon-high",
        rd(10_000, 2_000, 100_000, undefined, 0.075),
      ]);

      // Symlink escape rejection through bbRunner.poll across all three providers
      const sec = join(outside, "secret.jsonl");
      writeJsonl(sec, cOpus("10:00:05", "ms", 999, 99));
      linkFile(sec, join(cProj, "esc.jsonl"));
      linkFile(sec, join(xDay, "rollout-2026-12-02T10-00-03-esc.jsonl"));
      linkFile(sec, join(aHome, "brain/esc/.system_generated/logs/transcript.jsonl"));
      for (const [prov, envMap] of [
        ["acp-claude-primary", { CLAUDE_CONFIG_DIR: cHome }],
        ["acp-gpt6", { CODEX_HOME: xHome }],
        ["acp-antigravity", { ANTIGRAVITY_HOME: aHome }],
      ] as const) {
        const escRep = pollOne(
          makePollHarness(`thread-esc-${prov}`, prov, ws),
          "esc",
          envMap,
          "te1",
        );
        expect(escRep.work?.[0]?.evidence).toBeUndefined();
      }
    });
  });

  it("preserves legacy hasAdapterUsd holders across upgrade without re-billing late USD", () => {
    const preUpgradeHolder = {
      pollThread: "thread-upgrade",
      pollUpdatedAt: "100",
      pollLastSeq: "3",
      pollLastUsd: "0",
      pollRecentTurns: JSON.stringify([
        {
          id: "t-old",
          startedAt: ts("10:00:00.000"),
          endedAt: ts("10:00:10.000"),
          hasAdapterUsd: true,
        },
      ]),
    };
    const h = makePollHarness("thread-upgrade", "acp-claude-primary", undefined, preUpgradeHolder);
    const rep = h.poll(200, [
      logEv(
        4,
        "turn/usage",
        { inputTokens: 1_200, outputTokens: 300, costUsd: 0.42 },
        "t-old",
        "10:00:12",
      ),
      ctxCost(5, "t-old", "10:00:13", 0.42),
    ]);
    expect(rep.work).toEqual([
      {
        id: "t-old:cost:usage:4",
        startedAt: ts("10:00:00.000"),
        endedAt: ts("10:00:10.000"),
        evidence: {
          readings: { "tokens.input": 1_200, "tokens.output": 300 },
          readingsScope: "turn",
        },
      },
    ]);
    expect(rep.holder?.["pollLastUsd"]).toBe("0.42");
    expect(JSON.parse(rep.holder?.["pollRecentTurns"] ?? "[]")).toEqual([
      {
        id: "t-old",
        startedAt: ts("10:00:00.000"),
        endedAt: ts("10:00:10.000"),
        hasFixedUsd: true,
        recordedKeys: ["tokens.input", "tokens.output"],
        usageUsd: 0.42,
      },
    ]);
  });

  it("enforces cross-poll providerThreadId rank across serialized holders in both arrival orders", () => {
    withTempBox((box) => {
      const [cHome, ws] = [join(box, "claude-rank"), join(box, "ws-rank")];
      mkdirSync(ws, { recursive: true });
      const proj = join(cHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      writeJsonl(
        join(proj, "real-provider-id.jsonl"),
        cOpus("10:00:05", "mr1"),
        cOpus("10:01:05", "mr2"),
        cOpus("10:02:05", "mr3"),
      );

      // Order A: weak generic -> session -> explicit provider upgrades cleanly across polls
      const hUp = makePollHarness("thread-rank-up", "acp-claude-primary", ws);
      const upEvs = [
        logEv(1, "thread/identity", { threadId: "generic-id" }),
        logEv(2, "provider.env-resolved", { env: { CLAUDE_CONFIG_DIR: cHome } }),
        logEv(3, "turn/started", undefined, "tu1", "10:00:00"),
        logEv(4, "turn/completed", undefined, "tu1", "10:00:10"),
      ];
      const u1 = hUp.poll(100, upEvs);
      expect([
        u1.holder?.["pollProviderThreadId"],
        u1.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["generic-id", "generic"]);
      expect(u1.work?.[0]?.evidence).toBeUndefined();

      upEvs.push(
        logEv(5, "turn/started", { sessionId: "session-mid" }, "tu2", "10:01:00"),
        logEv(6, "turn/completed", undefined, "tu2", "10:01:10"),
      );
      const u2 = hUp.poll(200, upEvs);
      expect([
        u2.holder?.["pollProviderThreadId"],
        u2.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["session-mid", "session"]);

      upEvs.push(
        logEv(7, "thread/identity", { providerThreadId: "real-provider-id" }),
        logEv(8, "turn/started", undefined, "tu3", "10:02:00"),
        logEv(9, "turn/usage", { inputTokens: 12_345 }, "tu3", "10:02:05"),
        logEv(10, "turn/completed", undefined, "tu3", "10:02:10"),
      );
      const u3 = hUp.poll(300, upEvs);
      expect([
        u3.holder?.["pollProviderThreadId"],
        u3.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["real-provider-id", "provider"]);
      expect(u3.work?.[0]?.evidence?.readings).toEqual(
        rd(12_345, 2_000, undefined, undefined, 0.08),
      );

      // Order B: strong provider first -> later session & generic IDs never downgrade
      const hKeep = makePollHarness("thread-rank-keep", "acp-claude-primary", ws);
      const keepEvs = [
        logEv(1, "thread/identity", { providerThreadId: "real-provider-id" }),
        logEv(2, "provider.env-resolved", { env: { CLAUDE_CONFIG_DIR: cHome } }),
        logEv(3, "turn/started", undefined, "tk1", "10:00:00"),
        logEv(4, "turn/completed", undefined, "tk1", "10:00:10"),
      ];
      const k1 = hKeep.poll(100, keepEvs);
      expect([
        k1.holder?.["pollProviderThreadId"],
        k1.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["real-provider-id", "provider"]);
      expect(k1.work?.[0]?.evidence?.readings).toEqual(
        rd(10_000, 2_000, undefined, undefined, 0.08),
      );

      keepEvs.push(
        logEv(5, "thread/identity", { threadId: "weaker-generic" }),
        logEv(6, "turn/started", { sessionId: "weaker-session" }, "tk2", "10:01:00"),
        logEv(7, "turn/completed", undefined, "tk2", "10:01:10"),
      );
      const k2 = hKeep.poll(200, keepEvs);
      expect([
        k2.holder?.["pollProviderThreadId"],
        k2.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["real-provider-id", "provider"]);
      expect(k2.work?.[0]?.evidence?.readings).toEqual(
        rd(10_000, 2_000, undefined, undefined, 0.08),
      );

      // Legacy unranked holder: generic ID does not clobber it, explicit provider ID upgrades it
      const hLegacy = makePollHarness("thread-rank-legacy", "acp-claude-primary", ws, {
        pollThread: "thread-rank-legacy",
        pollUpdatedAt: "100",
        pollLastSeq: "2",
        pollProviderThreadId: "real-provider-id",
        pollTranscriptHomes: JSON.stringify({ claude: cHome }),
      });
      const l1 = hLegacy.poll(200, [
        logEv(3, "thread/identity", { threadId: "generic-late" }),
        logEv(4, "turn/started", undefined, "tl1", "10:00:00"),
        logEv(5, "turn/completed", undefined, "tl1", "10:00:10"),
      ]);
      expect(l1.holder?.["pollProviderThreadId"]).toBe("real-provider-id");
      expect(l1.work?.[0]?.evidence?.readings).toEqual(
        rd(10_000, 2_000, undefined, undefined, 0.08),
      );
    });
  });

  it("evicted fixed-USD guard suppresses only late USD, never unrelated evicted turn tokens", () => {
    const h = makePollHarness("thread-evict-tokens", "acp-claude-primary");
    const evs: { readonly seq: number }[] = [
      logEv(1, "turn/started", undefined, "t-fixed-a", "10:00:00"),
      logEv(
        2,
        "turn/usage",
        { inputTokens: 1_000, outputTokens: 200, costUsd: 0.5 },
        "t-fixed-a",
        "10:00:05",
      ),
      logEv(3, "turn/completed", undefined, "t-fixed-a", "10:00:10"),
      logEv(4, "turn/started", undefined, "t-zero-b", "10:00:11"),
      logEv(5, "turn/completed", undefined, "t-zero-b", "10:00:12"),
    ];
    let seq = 6;
    for (let i = 1; i <= 32; i++) {
      const mm = String(Math.floor(i / 60)).padStart(2, "0");
      const ss = String(i % 60).padStart(2, "0");
      const tid = `t-pad-${i}`;
      evs.push(
        logEv(seq++, "turn/started", undefined, tid, `10:${mm}:${ss}`),
        logEv(seq++, "turn/completed", undefined, tid, `10:${mm}:${ss}`),
      );
    }
    const p1 = h.poll(100, evs);
    expect(p1.holder?.["pollEvictedFixedUsd"]).toBe("1");

    const seqB = seq++;
    const seqA = seq++;
    const seqCtx = seq++;
    const seqMix = seq++;
    evs.push(
      logEv(seqB, "turn/usage", { inputTokens: 800, outputTokens: 120 }, "t-zero-b", "10:05:00"),
      logEv(seqA, "turn/usage", { costUsd: 0.5 }, "t-fixed-a", "10:05:01"),
      ctxCost(seqCtx, "t-fixed-a", "10:05:02", 0.75),
      logEv(
        seqMix,
        "turn/usage",
        { inputTokens: 300, outputTokens: 50, costUsd: 0.1 },
        "t-evicted-c",
        "10:05:03",
      ),
    );
    const p2 = h.poll(200, evs);
    expect(p2.work).toEqual([
      {
        id: `t-zero-b:cost:usage:${seqB}`,
        startedAt: ts("10:05:00.000"),
        endedAt: ts("10:05:00.000"),
        evidence: {
          readings: { "tokens.input": 800, "tokens.output": 120 },
          readingsScope: "turn",
        },
      },
      {
        id: `t-evicted-c:cost:usage:${seqMix}`,
        startedAt: ts("10:05:03.000"),
        endedAt: ts("10:05:03.000"),
        evidence: { readings: { "tokens.input": 300, "tokens.output": 50 }, readingsScope: "turn" },
      },
    ]);
  });
});

const usdRows = (rep: { readonly work?: readonly RunnerWork[] | undefined }) =>
  (rep.work ?? []).flatMap((w) => {
    const usd = w.evidence?.readings?.["usd"];
    return usd === undefined ? [] : [[w.id, usd] as const];
  });
const unscopedCost = (seq: number, hms: string, amount: number) =>
  logEv(
    seq,
    "thread/contextWindowUsage/updated",
    {
      contextWindowUsage: { cost: { amount, currency: "USD" } },
    },
    undefined,
    hms,
  );

describe("bbRunner.poll charges a stream usd delta only from a baseline that closed its turn (c-000577)", () => {
  it("a predecessor whose turn/usage fixed a usd above its stream snapshot gives the next turn no stream usd", () => {
    const h = makePollHarness("thread-fixed-pred", "acp-claude-primary");
    const first = h.poll(100, [
      ...idHdr("sess-fixed-pred", {}),
      logEv(3, "turn/started", undefined, "p", "10:00:00"),
      ctxCost(4, "p", "10:00:05", 0.1),
      logEv(5, "turn/completed", { usage: { costUsd: 0.25 } }, "p", "10:00:10"),
    ]);
    expect(usdRows(first)).toEqual([["p", 0.25]]);
    const second = h.poll(200, [
      logEv(6, "turn/started", undefined, "t", "10:01:00"),
      ctxCost(7, "t", "10:01:05", 0.37),
      logEv(8, "turn/completed", undefined, "t", "10:01:10"),
    ]);
    expect(usdRows(second)).toEqual([]);
  });

  it("a late turn/usage that fixes the predecessor's usd in the next poll keeps the next turn from double counting", () => {
    const h = makePollHarness("thread-late-pred", "acp-claude-primary");
    const first = h.poll(100, [
      ...idHdr("sess-late-pred", {}),
      logEv(3, "turn/started", undefined, "p", "10:00:00"),
      ctxCost(4, "p", "10:00:05", 0.1),
      logEv(5, "turn/completed", undefined, "p", "10:00:10"),
    ]);
    expect(usdRows(first)).toEqual([["p", 0.1]]);
    const second = h.poll(200, [
      logEv(6, "turn/usage", { costUsd: 0.25 }, "p", "10:00:20"),
      logEv(7, "turn/started", undefined, "t", "10:01:00"),
      ctxCost(8, "t", "10:01:05", 0.37),
      logEv(9, "turn/completed", undefined, "t", "10:01:10"),
    ]);
    expect(usdRows(second)).toEqual([["p:cost:usage:6", 0.15]]);
  });

  it("a predecessor with no turn/usage yet gives its successor no stream delta, and its late turn/usage tops up only itself", () => {
    const h = makePollHarness("thread-late-after-succ", "acp-claude-primary");
    const polls = [
      h.poll(100, [
        ...idHdr("sess-late-after-succ", {}),
        logEv(3, "turn/started", undefined, "p", "10:00:00"),
        ctxCost(4, "p", "10:00:05", 0.1),
        logEv(5, "turn/completed", undefined, "p", "10:00:10"),
      ]),
      h.poll(200, [
        logEv(6, "turn/started", undefined, "t", "10:01:00"),
        ctxCost(7, "t", "10:01:05", 0.37),
        logEv(8, "turn/completed", undefined, "t", "10:01:10"),
      ]),
      h.poll(300, [logEv(9, "turn/usage", { costUsd: 0.25 }, "p", "10:01:20")]),
    ];
    expect(polls.map(usdRows)).toEqual([[["p", 0.1]], [], [["p:cost:usage:9", 0.15]]]);
    const rows = polls.flatMap(usdRows);
    expect(rows.reduce((sum, [, usd]) => sum + usd, 0)).toBeLessThanOrEqual(0.37 + 1e-9);
  });

  it("a predecessor whose stream delta covers its turn/usage gives its successor the stream delta", () => {
    const h = makePollHarness("thread-closed-pred", "acp-claude-primary");
    const first = h.poll(100, [
      ...idHdr("sess-closed-pred", {}),
      logEv(3, "turn/started", undefined, "p", "10:00:00"),
      ctxCost(4, "p", "10:00:05", 0.25),
      logEv(5, "turn/completed", { usage: { costUsd: 0.25 } }, "p", "10:00:10"),
    ]);
    const second = h.poll(200, [
      logEv(6, "turn/started", undefined, "t", "10:01:00"),
      ctxCost(7, "t", "10:01:05", 0.37),
      logEv(8, "turn/completed", undefined, "t", "10:01:10"),
    ]);
    expect([...usdRows(first), ...usdRows(second)]).toEqual([
      ["p", 0.25],
      ["t", 0.12],
    ]);
  });

  it("an unscoped snapshot between turns goes to the completed turn however polls group the events", () => {
    const head = [
      ...idHdr("sess-unscoped", {}),
      logEv(3, "turn/started", undefined, "t1", "10:00:00"),
      ctxCost(4, "t1", "10:00:05", 0.1),
      logEv(5, "turn/completed", undefined, "t1", "10:00:10"),
    ];
    const snap = unscopedCost(6, "10:00:30", 0.25);
    const next = [
      logEv(7, "turn/started", undefined, "t2", "10:01:00"),
      logEv(8, "turn/completed", undefined, "t2", "10:01:10"),
    ];

    const apart = makePollHarness("thread-unscoped-apart", "acp-claude-primary");
    apart.poll(100, head);
    const apartRows = [
      ...usdRows(apart.poll(200, [...head, snap])),
      ...usdRows(apart.poll(300, [...head, snap, ...next])),
    ];

    const together = makePollHarness("thread-unscoped-together", "acp-claude-primary");
    together.poll(100, head);
    const togetherRep = together.poll(200, [...head, snap, ...next]);

    expect(apartRows).toEqual([["t1:cost:6", 0.15]]);
    expect(usdRows(togetherRep)).toEqual(apartRows);
    // t2 has no known cost: its row carries no reading, never an invented 0.
    expect(togetherRep.work?.find((w) => w.id === "t2")?.evidence).toBeUndefined();
  });
});
