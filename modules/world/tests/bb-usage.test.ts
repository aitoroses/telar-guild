import { describe, expect, it } from "vitest";
import {
  MODEL_PRICING,
  attributeTranscriptUsage,
  calculateUsageUsd,
  lookupModelPricing,
  normalizeModelId,
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
  type TranscriptUsageEntry,
} from "../index.ts";

const jsonl = (...items: readonly unknown[]): string =>
  items.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("\n");

const claudeMsg = (ts: string, id: string, model: string, usage: Record<string, unknown>) => ({
  type: "assistant",
  timestamp: ts,
  message: { id, model, usage },
});

const codexCount = (ts: string, info: Record<string, unknown> | null) => ({
  type: "event_msg",
  timestamp: ts,
  payload: { type: "token_count", info },
});

const mkEntry = (
  iso: string,
  model: string,
  input: number,
  output: number,
  cacheRead = 0,
  cacheWrite5m = 0,
  cacheWrite1h = 0,
): TranscriptUsageEntry => ({
  timestampMs: Date.parse(iso),
  model,
  tokens: { input, output, cacheRead, cacheWrite5m, cacheWrite1h },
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

  it("carries sourced rates for every active seat model and returns undefined for unknown models", () => {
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
    for (const id of active) expect(lookupModelPricing(id)?.source.length).toBeGreaterThan(0);
    expect(lookupModelPricing("unknown-model-9")).toBeUndefined();
    expect(lookupModelPricing("toString")).toBeUndefined();
    expect(calculateUsageUsd("unknown-model-9", { input: 1_000, output: 500 })).toBeUndefined();
    expect(calculateUsageUsd("claude-opus-5-5", { input: -1, output: 100 })).toBeUndefined();
  });

  it("prices all active models with 100.0% accuracy including claude-haiku-5-5 <=100K and >100K", () => {
    const cases: readonly (readonly [string, Parameters<typeof calculateUsageUsd>[1], number])[] = [
      // opus: (100k*4 + 20k*20 + 500k*0.2 + 40k*5 + 10k*8)/1e6 = 1.18
      [
        "claude-opus-5-5",
        {
          input: 100_000,
          output: 20_000,
          cacheRead: 500_000,
          cacheWrite5m: 40_000,
          cacheWrite1h: 10_000,
        },
        1.18,
      ],
      // sonnet: (200k*2 + 50k*10 + 100k*0.1 + 20k*2.5 + 10k*4)/1e6 = 1.0
      [
        "claude-sonnet-5-5",
        {
          input: 200_000,
          output: 50_000,
          cacheRead: 100_000,
          cacheWrite5m: 20_000,
          cacheWrite1h: 10_000,
        },
        1,
      ],
      // fable: (50k*8 + 10k*40 + 250k*0.2 + 20k*10 + 5k*16)/1e6 = 1.13
      [
        "claude-fable-5-2",
        {
          input: 50_000,
          output: 10_000,
          cacheRead: 250_000,
          cacheWrite5m: 20_000,
          cacheWrite1h: 5_000,
        },
        1.13,
      ],
      // haiku exact 100,000 prompt boundary (<=100K): (40k*0.1 + 10k*0.5 + 40k*0.01 + 16k*0.125 + 4k*0.2)/1e6 = 0.0122
      [
        "claude-haiku-5-5",
        {
          input: 40_000,
          output: 10_000,
          cacheRead: 40_000,
          cacheWrite5m: 16_000,
          cacheWrite1h: 4_000,
        },
        0.0122,
      ],
      // haiku 100,001 prompt boundary (>100K): (40001*0.5 + 10k*2.5 + 40k*0.05 + 16k*0.625 + 4k*1)/1e6 = 0.0610005
      [
        "claude-haiku-5-5",
        {
          input: 40_001,
          output: 10_000,
          cacheRead: 40_000,
          cacheWrite5m: 16_000,
          cacheWrite1h: 4_000,
        },
        0.0610005,
      ],
      // gpt-6.2-sol & gpt-6.1-sol: (100k*2 + 25k*10 + 500k*0.1)/1e6 = 0.5
      ["gpt-6.2-sol", { input: 100_000, output: 25_000, cacheRead: 500_000 }, 0.5],
      ["gpt-6.1-sol", { input: 100_000, output: 25_000, cacheRead: 500_000 }, 0.5],
      // gemini-4-neon effort variants: (100k*3 + 20k*15 + 400k*0.15)/1e6 = 0.66
      ["gemini-4-neon-high", { input: 100_000, output: 20_000, cacheRead: 400_000 }, 0.66],
      ["gemini-4-neon-medium", { input: 100_000, output: 20_000, cacheRead: 400_000 }, 0.66],
    ];
    for (const [model, tokens, expected] of cases) {
      expect(calculateUsageUsd(model, tokens)).toBe(expected);
    }
  });
});

describe("bb-transcripts: Claude, Codex, and Antigravity decoders", () => {
  it("decodes Claude JSONL with message.id dedup, 5m/1h cache writes, and exact USD", () => {
    const entries = parseClaudeTranscript(
      jsonl(
        "not-valid-json{",
        { type: "user", timestamp: "2026-12-02T10:00:00Z", message: { role: "user" } },
        claudeMsg("2026-12-02T10:00:02.100Z", "m1", "claude-opus-5-5", {
          input_tokens: 10_000,
          output_tokens: 5,
          cache_read_input_tokens: 50_000,
        }),
        claudeMsg("2026-12-02T10:00:04.500Z", "m1", "claude-opus-5-5", {
          input_tokens: 10_000,
          output_tokens: 2_000,
          cache_read_input_tokens: 50_000,
          cache_creation_input_tokens: 15_000,
          cache_creation: { ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 5_000 },
        }),
        claudeMsg("2026-12-02T10:00:08.000Z", "m2", "claude-sonnet-5-5-20261101", {
          input_tokens: 20_000,
          output_tokens: 5_000,
          cache_creation_input_tokens: 8_000,
        }),
      ),
    );
    expect(entries).toHaveLength(2);
    const [e0, e1] = entries;
    if (e0 === undefined || e1 === undefined) throw new Error("expected 2 entries");
    expect(e0.tokens).toEqual({
      input: 10_000,
      output: 2_000,
      cacheRead: 50_000,
      cacheWrite5m: 10_000,
      cacheWrite1h: 5_000,
    });
    expect(calculateUsageUsd(e0.model, e0.tokens)).toBe(0.18);
    expect(calculateUsageUsd(e1.model, e1.tokens)).toBe(0.11);
  });

  it("decodes Codex JSONL with deltas, dedup, info:null skip, reset fallback, and exact USD", () => {
    const entries = parseCodexTranscript(
      jsonl(
        "{corrupt",
        {
          type: "session_meta",
          timestamp: "2026-12-02T10:00:00Z",
          payload: { model: "gpt-6.1-sol" },
        },
        codexCount("2026-12-02T10:00:01Z", null),
        codexCount("2026-12-02T10:00:03Z", {
          total_token_usage: {
            input_tokens: 20_000,
            cached_input_tokens: 15_000,
            output_tokens: 1_000,
          },
        }),
        codexCount("2026-12-02T10:00:04Z", {
          total_token_usage: {
            input_tokens: 20_000,
            cached_input_tokens: 15_000,
            output_tokens: 1_000,
          },
        }),
        {
          type: "turn_context",
          timestamp: "2026-12-02T10:00:05Z",
          payload: { collaboration_mode: { settings: { model: "gpt-6.2-sol" } } },
        },
        codexCount("2026-12-02T10:00:08Z", {
          total_token_usage: {
            input_tokens: 50_000,
            cached_input_tokens: 35_000,
            output_tokens: 3_000,
          },
        }),
        {
          type: "turn_context",
          timestamp: "2026-12-02T10:00:10Z",
          payload: { model: "gpt-6.2-sol" },
        },
        codexCount("2026-12-02T10:00:12Z", {
          total_token_usage: {
            input_tokens: 12_000,
            cached_input_tokens: 8_000,
            output_tokens: 500,
          },
          last_token_usage: { input_tokens: 6_000, cached_input_tokens: 4_000, output_tokens: 500 },
        }),
      ),
    );
    expect(entries).toHaveLength(3);
    const [e0, e1, e2] = entries;
    if (e0 === undefined || e1 === undefined || e2 === undefined) {
      throw new Error("expected 3 entries");
    }
    expect(e0).toMatchObject({
      model: "gpt-6.1-sol",
      tokens: { input: 5_000, output: 1_000, cacheRead: 15_000, cacheWrite5m: 0, cacheWrite1h: 0 },
    });
    expect(e1).toMatchObject({
      model: "gpt-6.2-sol",
      tokens: { input: 10_000, output: 2_000, cacheRead: 20_000, cacheWrite5m: 0, cacheWrite1h: 0 },
    });
    expect(e2).toMatchObject({
      model: "gpt-6.2-sol",
      tokens: { input: 2_000, output: 500, cacheRead: 4_000, cacheWrite5m: 0, cacheWrite1h: 0 },
    });
    expect(calculateUsageUsd(e0.model, e0.tokens)).toBe(0.0215);
    expect(calculateUsageUsd(e1.model, e1.tokens)).toBe(0.042);
    expect(calculateUsageUsd(e2.model, e2.tokens)).toBe(0.0094);
  });

  it("decodes Antigravity multi-step PLANNER_RESPONSE records across effort suffixes with exact USD", () => {
    const entries = parseAntigravityTranscript(
      jsonl(
        "bad-line",
        { type: "TOOL_CALL", created_at: "2026-12-02T10:00:01Z" },
        {
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-02T10:00:05.000Z",
          model: "gemini-4-neon-high",
          input_tokens: 20_000,
          cache_read_tokens: 100_000,
          output_tokens: 4_000,
        },
        {
          type: "CORTEX_STEP_TYPE_PLANNER_RESPONSE",
          metadata: { created_at: "2026-12-02T10:00:10.000Z" },
          planner_response: {
            model: "gemini-4-neon-medium",
            usage: { input_tokens: 10_000, cache_read_tokens: 200_000, output_tokens: 2_000 },
          },
        },
        {
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-02T10:00:15.000Z",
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
    if (e0 === undefined || e1 === undefined || e2 === undefined) {
      throw new Error("expected 3 entries");
    }
    expect(calculateUsageUsd(e0.model, e0.tokens)).toBe(0.135);
    expect(calculateUsageUsd(e1.model, e1.tokens)).toBe(0.09);
    expect(calculateUsageUsd(e2.model, e2.tokens)).toBe(0.1);
  });
});

describe("bb-transcripts: attributeTranscriptUsage", () => {
  it("sorts turns, applies +-2s skew, midpoint-splits overlaps, ignores out-of-window, and sets holder", () => {
    const turns = [
      { id: "t2", startedAt: "2026-12-02T10:00:21.000Z", endedAt: "2026-12-02T10:00:30.000Z" },
      { id: "t1", startedAt: "2026-12-02T10:00:10.000Z", endedAt: "2026-12-02T10:00:20.000Z" },
    ];
    // t1 skewed [08s, 22s), t2 skewed [19s, 32s) -> midpoint split at 20.500s
    const result = attributeTranscriptUsage(turns, [
      mkEntry("2026-12-02T10:00:05.000Z", "gpt-6.2-sol", 9_999, 999),
      mkEntry("2026-12-02T10:00:08.500Z", "gpt-6.2-sol", 10_000, 1_000),
      mkEntry("2026-12-02T10:00:20.499Z", "gpt-6.2-sol", 5_000, 500),
      mkEntry("2026-12-02T10:00:20.500Z", "gpt-6.2-sol", 20_000, 2_000, 10_000),
      mkEntry("2026-12-02T10:00:35.000Z", "gpt-6.2-sol", 8_888, 888),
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
      { id: "t-haiku", startedAt: "2026-12-02T10:00:00.000Z", endedAt: "2026-12-02T10:00:10.000Z" },
      { id: "t-mixed", startedAt: "2026-12-02T10:01:00.000Z", endedAt: "2026-12-02T10:01:10.000Z" },
      { id: "t-unk", startedAt: "2026-12-02T10:02:00.000Z", endedAt: "2026-12-02T10:02:10.000Z" },
    ];
    const result = attributeTranscriptUsage(turns, [
      // Two 60K haiku calls in one turn (120K summed, each <=100K -> 2 * 0.0065 = 0.013)
      mkEntry("2026-12-02T10:00:02.000Z", "claude-haiku-5-5", 60_000, 1_000),
      mkEntry("2026-12-02T10:00:06.000Z", "claude-haiku-5-5", 60_000, 1_000),
      // Mixed turn: >100K haiku (0.06) + fable (0.12) = 0.18
      mkEntry("2026-12-02T10:01:02.000Z", "claude-haiku-5-5", 110_000, 2_000),
      mkEntry("2026-12-02T10:01:06.000Z", "claude-fable-5-2", 10_000, 1_000),
      // Mixed known + unknown model -> tokens kept, usd omitted (never guessed)
      mkEntry("2026-12-02T10:02:02.000Z", "claude-sonnet-5-5", 2_000, 500),
      mkEntry("2026-12-02T10:02:04.000Z", "custom-local-model", 5_000, 1_000),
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
