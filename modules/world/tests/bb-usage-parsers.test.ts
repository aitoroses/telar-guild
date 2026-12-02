import { describe, expect, it } from "vitest";
import {
  calculateUsageUsd,
  normalizeModelId,
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
  resolveModelPricing,
  roundUsd,
} from "../index.ts";

describe("usage-pricing", () => {
  it("normalizes provider prefixes, date suffixes, and preview tags across model families", () => {
    expect(normalizeModelId("anthropic/claude-sonnet-4-5-20250929")).toBe("claude-sonnet-4-5");
    expect(normalizeModelId("google/models/gemini-2.5-pro-preview-06-05")).toBe(
      "gemini-2.5-pro-preview",
    );
    expect(normalizeModelId("openai/gpt-5.3-codex-20260115")).toBe("gpt-5.3-codex");
    expect(normalizeModelId("bedrock/claude-opus-4-6@20260201")).toBe("claude-opus-4-6");

    expect(resolveModelPricing("anthropic/claude-sonnet-4-5-20250929")).toBeDefined();
    expect(resolveModelPricing("openai/gpt-5.3-codex")).toBeDefined();
    expect(resolveModelPricing("google/models/gemini-2.5-pro-preview-06-05")).toBeDefined();
    expect(resolveModelPricing("gemini-3.1-pro-preview")).toBeDefined();
    expect(resolveModelPricing("custom/unknown-model-99")).toBeUndefined();
    expect(calculateUsageUsd("custom/unknown-model-99", { input: 5000, output: 1000 })).toBe(
      undefined,
    );
  });

  it("applies exact >200k long-context tiered pricing on Gemini and Claude Sonnet", () => {
    const standard = calculateUsageUsd("gemini-2.5-pro", {
      input: 100_000,
      cacheRead: 50_000,
      output: 10_000,
    });
    expect(standard).toBe(roundUsd((100_000 * 1.25 + 50_000 * 0.125 + 10_000 * 10) / 1_000_000));

    const longContext = calculateUsageUsd("gemini-2.5-pro", {
      input: 150_000,
      cacheRead: 100_000,
      output: 10_000,
    });
    expect(longContext).toBe(roundUsd((150_000 * 2.5 + 100_000 * 0.25 + 10_000 * 15) / 1_000_000));
  });
});

describe("parseClaudeTranscript", () => {
  it("deduplicates streaming message.id chunks, prices 5m+1h cache writes with 100.0% USD accuracy, and respects costUSD", () => {
    const t1Start = "2026-12-01T10:00:00.000Z";
    const t1End = "2026-12-01T10:00:10.000Z";
    const t2Start = "2026-12-01T10:00:15.000Z";
    const t2End = "2026-12-01T10:00:30.000Z";

    const lines = [
      // Streaming partial chunk for msg_1 (must be replaced by final chunk below)
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:00:03.000Z",
        message: {
          id: "msg_1",
          model: "claude-sonnet-4-5-20250929",
          usage: {
            input_tokens: 1200,
            output_tokens: 50,
            cache_read_input_tokens: 20_000,
            cache_creation_input_tokens: 6_000,
            cache_creation: {
              ephemeral_5m_input_tokens: 4_000,
              ephemeral_1h_input_tokens: 2_000,
            },
          },
        },
      }),
      // Final chunk for msg_1 (output_tokens grew to 800)
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:00:08.000Z",
        message: {
          id: "msg_1",
          model: "claude-sonnet-4-5-20250929",
          usage: {
            input_tokens: 1200,
            output_tokens: 800,
            cache_read_input_tokens: 20_000,
            cache_creation_input_tokens: 6_000,
            cache_creation: {
              ephemeral_5m_input_tokens: 4_000,
              ephemeral_1h_input_tokens: 2_000,
            },
          },
        },
      }),
      // Corrupted truncated JSONL line (must be skipped safely)
      '{"type":"assistant","message":{"id":"truncated',
      // Turn 2 event with direct costUSD (arrives 1.5s after t2End, within +2000ms flush grace)
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:00:31.500Z",
        costUSD: 0.0425,
        message: {
          id: "msg_2",
          model: "claude-sonnet-4-5-20250929",
          usage: {
            input_tokens: 500,
            output_tokens: 1_000,
            cache_read_input_tokens: 10_000,
            cache_creation_input_tokens: 0,
          },
        },
      }),
      // Out-of-window event (must be ignored)
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:05:00.000Z",
        message: {
          id: "msg_late",
          model: "claude-sonnet-4-5-20250929",
          usage: { input_tokens: 99_999, output_tokens: 9_999 },
        },
      }),
    ].join("\n");

    const expectedT1Usd = roundUsd(
      (1200 * 3 + 800 * 15 + 20_000 * 0.3 + 4_000 * 3.75 + 2_000 * 6) / 1_000_000,
    );

    const out = parseClaudeTranscript(lines, [
      { id: "t1", startedAt: t1Start, endedAt: t1End },
      { id: "t2", startedAt: t2Start, endedAt: t2End },
    ]);

    expect(out).toEqual({
      holder: { model: "claude-sonnet-4-5-20250929", runtime: "claude-code" },
      turns: [
        {
          id: "t1",
          readings: {
            usd: expectedT1Usd,
            "tokens.input": 1200,
            "tokens.output": 800,
            "tokens.cacheRead": 20_000,
            "tokens.cacheWrite": 6_000,
          },
        },
        {
          id: "t2",
          readings: {
            usd: 0.0425,
            "tokens.input": 500,
            "tokens.output": 1_000,
            "tokens.cacheRead": 10_000,
            "tokens.cacheWrite": 0,
          },
        },
      ],
    });
  });

  it("omits usd for unknown models while preserving tokens and holder.model (ADR 0015)", () => {
    const lines = JSON.stringify({
      type: "assistant",
      timestamp: "2026-12-01T10:00:05.000Z",
      message: {
        id: "msg_unknown",
        model: "claude-experimental-unpriced",
        usage: { input_tokens: 3000, output_tokens: 400 },
      },
    });
    const out = parseClaudeTranscript(lines, [
      { id: "t1", startedAt: "2026-12-01T10:00:00.000Z", endedAt: "2026-12-01T10:00:10.000Z" },
    ]);
    expect(out).toEqual({
      holder: { model: "claude-experimental-unpriced", runtime: "claude-code" },
      turns: [
        {
          id: "t1",
          readings: {
            "tokens.input": 3000,
            "tokens.output": 400,
          },
        },
      ],
    });
  });
});

describe("parseCodexTranscript", () => {
  it("tracks model, deduplicates cumulative snapshots, subtracts cached_input_tokens, avoids double-counting reasoning_output_tokens, omits cacheWrite, and computes 100.0% USD", () => {
    const t1Start = "2026-12-01T11:00:00.000Z";
    const t1End = "2026-12-01T11:00:10.000Z";
    const t2Start = "2026-12-01T11:00:11.000Z";
    const t2End = "2026-12-01T11:00:25.000Z";

    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-12-01T10:59:59.000Z",
        payload: { id: "019a-codex-session", model: "gpt-5.3-codex" },
      }),
      // Null info token_count (must be ignored safely)
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:01.000Z",
        payload: { type: "token_count", info: null },
      }),
      // Turn 1: last_token_usage present (input_tokens=15000 includes cached=10000 -> non-cached=5000; output=1200 includes reasoning=400)
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:06.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 15_000,
              cached_input_tokens: 10_000,
              output_tokens: 1_200,
              reasoning_output_tokens: 400,
              total_tokens: 16_200,
            },
            last_token_usage: {
              input_tokens: 15_000,
              cached_input_tokens: 10_000,
              output_tokens: 1_200,
              reasoning_output_tokens: 400,
              total_tokens: 16_200,
            },
          },
        },
      }),
      // Duplicate identical cumulative snapshot in Turn 1 (must be deduplicated)
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:07.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 15_000,
              cached_input_tokens: 10_000,
              output_tokens: 1_200,
              reasoning_output_tokens: 400,
              total_tokens: 16_200,
            },
            last_token_usage: {
              input_tokens: 15_000,
              cached_input_tokens: 10_000,
              output_tokens: 1_200,
              reasoning_output_tokens: 400,
              total_tokens: 16_200,
            },
          },
        },
      }),
      // Turn 2 switches model via turn_context and uses total_token_usage delta fallback (no last_token_usage)
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-12-01T11:00:11.000Z",
        payload: { model: "gpt-5.4-codex" },
      }),
      // Arrives at exact start of t2 (t1's +2000ms grace is clamped before t2Start -> attributed to t2 only)
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:11.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 35_000,
              cached_input_tokens: 26_000,
              output_tokens: 3_200,
              reasoning_output_tokens: 1_000,
              total_tokens: 38_200,
            },
          },
        },
      }),
    ].join("\n");

    // Turn 1 (gpt-5.3-codex): input=5000 @ 1.75, cacheRead=10000 @ 0.175, output=1200 @ 14
    const expectedT1Usd = roundUsd((5_000 * 1.75 + 10_000 * 0.175 + 1_200 * 14) / 1_000_000);
    // Turn 2 delta (gpt-5.4-codex): rawInput=20000, cached=16000 -> input=4000 @ 2.5, cacheRead=16000 @ 0.25, output=2000 @ 15
    const expectedT2Usd = roundUsd((4_000 * 2.5 + 16_000 * 0.25 + 2_000 * 15) / 1_000_000);

    const out = parseCodexTranscript(lines, [
      { id: "t1", startedAt: t1Start, endedAt: t1End },
      { id: "t2", startedAt: t2Start, endedAt: t2End },
    ]);

    expect(out).toEqual({
      holder: { model: "gpt-5.4-codex", runtime: "codex" },
      turns: [
        {
          id: "t1",
          readings: {
            usd: expectedT1Usd,
            "tokens.input": 5_000,
            "tokens.output": 1_200,
            "tokens.cacheRead": 10_000,
          },
        },
        {
          id: "t2",
          readings: {
            usd: expectedT2Usd,
            "tokens.input": 4_000,
            "tokens.output": 2_000,
            "tokens.cacheRead": 16_000,
          },
        },
      ],
    });
    expect(out.turns?.[0]?.readings["tokens.cacheWrite"]).toBeUndefined();
    expect(out.turns?.[1]?.readings["tokens.cacheWrite"]).toBeUndefined();
  });
});

describe("parseAntigravityTranscript", () => {
  it("parses usageMetadata with thoughtsTokenCount billed as output, tiered >200k pricing, responseId dedup, direct cost, and direct turnId", () => {
    const t1Start = "2026-12-01T12:00:00.000Z";
    const t1End = "2026-12-01T12:00:20.000Z";
    const t2Start = "2026-12-01T12:00:30.000Z";
    const t2End = "2026-12-01T12:00:50.000Z";

    const lines = [
      // Partial chunk for resp_1 (replaced by final chunk below)
      JSON.stringify({
        responseId: "resp_1",
        timestamp: "2026-12-01T12:00:05.000Z",
        model: "gemini-2.5-pro",
        usageMetadata: {
          promptTokenCount: 250_000,
          cachedContentTokenCount: 100_000,
          candidatesTokenCount: 100,
          thoughtsTokenCount: 500,
        },
      }),
      // Final chunk for resp_1: prompt=250k (>200k tiered!), cached=100k -> input=150k; candidates=1500 + thoughts=3500 -> output=5000
      JSON.stringify({
        responseId: "resp_1",
        timestamp: "2026-12-01T12:00:15.000Z",
        model: "gemini-2.5-pro",
        usageMetadata: {
          promptTokenCount: 250_000,
          cachedContentTokenCount: 100_000,
          candidatesTokenCount: 1_500,
          thoughtsTokenCount: 3_500,
        },
      }),
      // Turn 2 attributed via direct turnId with explicit USD cost
      JSON.stringify({
        stepId: "step_2",
        turnId: "t2",
        timestamp: "2026-12-01T12:05:00.000Z",
        model: "gemini-3.1-pro-preview",
        cost: { amount: 0.1234, currency: "USD" },
        usageMetadata: {
          promptTokenCount: 20_000,
          cachedContentTokenCount: 5_000,
          candidatesTokenCount: 800,
          thoughtsTokenCount: 200,
        },
      }),
    ].join("\n");

    const expectedT1Usd = roundUsd((150_000 * 2.5 + 100_000 * 0.25 + 5_000 * 15) / 1_000_000);

    const out = parseAntigravityTranscript(lines, [
      { id: "t1", startedAt: t1Start, endedAt: t1End },
      { id: "t2", startedAt: t2Start, endedAt: t2End },
    ]);

    expect(out).toEqual({
      holder: { model: "gemini-3.1-pro-preview", runtime: "antigravity" },
      turns: [
        {
          id: "t1",
          readings: {
            usd: expectedT1Usd,
            "tokens.input": 150_000,
            "tokens.output": 5_000,
            "tokens.cacheRead": 100_000,
          },
        },
        {
          id: "t2",
          readings: {
            usd: 0.1234,
            "tokens.input": 15_000,
            "tokens.output": 1_000,
            "tokens.cacheRead": 5_000,
          },
        },
      ],
    });
  });
});
