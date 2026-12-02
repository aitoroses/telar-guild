import { describe, expect, it } from "vitest";
import {
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
} from "../index.ts";

const roundUsd = (n: number): number => Number(n.toFixed(10));

describe("usage-parsers pricing and normalization", () => {
  it("normalizes provider prefixes, date suffixes, and preview tags, and applies >200k tiered pricing", () => {
    const window = [
      { id: "t1", startedAt: "2026-12-01T10:00:00.000Z", endedAt: "2026-12-01T10:00:10.000Z" },
    ];

    const claudePrefixed = parseClaudeTranscript(
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:00:05.000Z",
        message: {
          id: "m-prefixed",
          model: "anthropic/claude-sonnet-4-5-20250929",
          usage: { input_tokens: 1000, output_tokens: 500 },
        },
      }),
      window,
    );
    expect(claudePrefixed.turns?.[0]?.readings.usd).toBe(
      roundUsd((1000 * 3 + 500 * 15) / 1_000_000),
    );

    const geminiStandard = parseAntigravityTranscript(
      JSON.stringify({
        responseId: "r-std",
        timestamp: "2026-12-01T10:00:05.000Z",
        model: "google/models/gemini-2.5-pro-preview-06-05",
        usageMetadata: {
          promptTokenCount: 150_000,
          cachedContentTokenCount: 50_000,
          candidatesTokenCount: 10_000,
        },
      }),
      window,
    );
    expect(geminiStandard.turns?.[0]?.readings.usd).toBe(
      roundUsd((100_000 * 1.25 + 50_000 * 0.125 + 10_000 * 10) / 1_000_000),
    );

    const geminiLong = parseAntigravityTranscript(
      JSON.stringify({
        responseId: "r-long",
        timestamp: "2026-12-01T10:00:05.000Z",
        model: "gemini-2.5-pro",
        usageMetadata: {
          promptTokenCount: 250_000,
          cachedContentTokenCount: 100_000,
          candidatesTokenCount: 10_000,
        },
      }),
      window,
    );
    expect(geminiLong.turns?.[0]?.readings.usd).toBe(
      roundUsd((150_000 * 2.5 + 100_000 * 0.25 + 10_000 * 15) / 1_000_000),
    );
  });
});

describe("parseClaudeTranscript", () => {
  it("deduplicates streaming message.id chunks, prices 5m+1h cache writes with 100.0% USD accuracy, and respects costUSD", () => {
    const t1Start = "2026-12-01T10:00:00.000Z";
    const t1End = "2026-12-01T10:00:10.000Z";
    const t2Start = "2026-12-01T10:00:15.000Z";
    const t2End = "2026-12-01T10:00:30.000Z";

    const lines = [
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
      '{"type":"assistant","message":{"id":"truncated',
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

  it("merges partial streaming snapshots monotonically without wiping prior billed counters", () => {
    const lines = [
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:00:02.000Z",
        message: {
          id: "msg_partial",
          model: "claude-sonnet-4-5",
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 500,
          },
        },
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:00:04.000Z",
        message: {
          id: "msg_partial",
          model: "claude-sonnet-4-5",
          usage: {
            output_tokens: 8,
          },
        },
      }),
    ].join("\n");

    const out = parseClaudeTranscript(lines, [
      { id: "t1", startedAt: "2026-12-01T10:00:00.000Z", endedAt: "2026-12-01T10:00:10.000Z" },
    ]);

    expect(out).toEqual({
      holder: { model: "claude-sonnet-4-5", runtime: "claude-code" },
      turns: [
        {
          id: "t1",
          readings: {
            usd: roundUsd((100 * 3 + 500 * 0.3 + 8 * 15) / 1_000_000),
            "tokens.input": 100,
            "tokens.output": 8,
            "tokens.cacheRead": 500,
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
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:01.000Z",
        payload: { type: "token_count", info: null },
      }),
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
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-12-01T11:00:11.000Z",
        payload: { model: "gpt-5.4-codex" },
      }),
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

    const expectedT1Usd = roundUsd((5_000 * 1.75 + 10_000 * 0.175 + 1_200 * 14) / 1_000_000);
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

  it("falls back to timestamp bucketing when Codex payload.turn_id is in Codex namespace rather than BB turnId", () => {
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-12-01T11:00:00.000Z",
        payload: { model: "gpt-5.3-codex" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:05.000Z",
        payload: {
          type: "token_count",
          turn_id: "codex-provider-turn-uuid-99",
          info: {
            last_token_usage: {
              input_tokens: 9_000,
              cached_input_tokens: 3_000,
              output_tokens: 600,
            },
          },
        },
      }),
    ].join("\n");

    const out = parseCodexTranscript(lines, [
      {
        id: "bb-turn-1",
        startedAt: "2026-12-01T11:00:00.000Z",
        endedAt: "2026-12-01T11:00:10.000Z",
      },
    ]);

    expect(out).toEqual({
      holder: { model: "gpt-5.3-codex", runtime: "codex" },
      turns: [
        {
          id: "bb-turn-1",
          readings: {
            usd: roundUsd((6_000 * 1.75 + 3_000 * 0.175 + 600 * 14) / 1_000_000),
            "tokens.input": 6_000,
            "tokens.output": 600,
            "tokens.cacheRead": 3_000,
          },
        },
      ],
    });
  });

  it("does not charge a delayed flush from a prior providerTurnId arriving 50ms into the next BB turn", () => {
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-12-01T11:00:00.000Z",
        payload: { model: "gpt-5.3-codex" },
      }),
      // Prior provider turn originated at 11:00:01Z (before bb-turn-2 starts at 11:00:10Z)
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-12-01T11:00:01.000Z",
        payload: { model: "gpt-5.3-codex", turn_id: "codex-prev-turn" },
      }),
      // Delayed flush from codex-prev-turn arrives 50ms into bb-turn-2 (11:00:10.050Z)
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:10.050Z",
        payload: {
          type: "token_count",
          turn_id: "codex-prev-turn",
          info: {
            last_token_usage: {
              input_tokens: 77,
              cached_input_tokens: 0,
              output_tokens: 20,
            },
          },
        },
      }),
      // Actual bb-turn-2 event from a new provider turn_id
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-12-01T11:00:10.200Z",
        payload: { model: "gpt-5.3-codex", turn_id: "codex-next-turn" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-01T11:00:15.000Z",
        payload: {
          type: "token_count",
          turn_id: "codex-next-turn",
          info: {
            last_token_usage: {
              input_tokens: 2_000,
              cached_input_tokens: 500,
              output_tokens: 100,
            },
          },
        },
      }),
    ].join("\n");

    const out = parseCodexTranscript(
      lines,
      [
        {
          id: "bb-turn-2",
          startedAt: "2026-12-01T11:00:10.000Z",
          endedAt: "2026-12-01T11:00:20.000Z",
        },
      ],
      [
        {
          id: "bb-turn-1",
          startedAt: "2026-12-01T11:00:00.000Z",
          endedAt: "2026-12-01T11:00:10.000Z",
        },
      ],
    );

    expect(out).toEqual({
      holder: { model: "gpt-5.3-codex", runtime: "codex" },
      turns: [
        {
          id: "bb-turn-2",
          readings: {
            usd: roundUsd((1_500 * 1.75 + 500 * 0.175 + 100 * 14) / 1_000_000),
            "tokens.input": 1_500,
            "tokens.output": 100,
            "tokens.cacheRead": 500,
          },
        },
      ],
    });

    // Also declines when delayed event directly names a contextTurn BB ID 50ms into bb-turn-2
    const delayedContextId = JSON.stringify({
      type: "assistant",
      turnId: "bb-turn-1",
      timestamp: "2026-12-01T11:00:10.050Z",
      message: {
        id: "m-delayed",
        model: "claude-sonnet-4-5",
        usage: { input_tokens: 77, output_tokens: 10 },
      },
    });
    const claudeOut = parseClaudeTranscript(
      delayedContextId,
      [
        {
          id: "bb-turn-2",
          startedAt: "2026-12-01T11:00:10.000Z",
          endedAt: "2026-12-01T11:00:20.000Z",
        },
      ],
      [
        {
          id: "bb-turn-1",
          startedAt: "2026-12-01T11:00:00.000Z",
          endedAt: "2026-12-01T11:00:10.000Z",
        },
      ],
    );
    expect(claudeOut.turns).toBeUndefined();
  });
});

describe("parseAntigravityTranscript", () => {
  it("parses usageMetadata with thoughtsTokenCount billed as output, tiered >200k pricing, responseId dedup, direct cost, and direct turnId", () => {
    const t1Start = "2026-12-01T12:00:00.000Z";
    const t1End = "2026-12-01T12:00:20.000Z";
    const t2Start = "2026-12-01T12:00:30.000Z";
    const t2End = "2026-12-01T12:00:50.000Z";

    const lines = [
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

  it("merges partial Antigravity responseId snapshots monotonically without dropping prior counters", () => {
    const lines = [
      JSON.stringify({
        responseId: "resp_partial",
        timestamp: "2026-12-01T12:00:02.000Z",
        model: "gemini-3-flash",
        usageMetadata: {
          promptTokenCount: 1_200,
          cachedContentTokenCount: 200,
        },
      }),
      JSON.stringify({
        responseId: "resp_partial",
        timestamp: "2026-12-01T12:00:05.000Z",
        model: "gemini-3-flash",
        usageMetadata: {
          candidatesTokenCount: 300,
          thoughtsTokenCount: 100,
        },
      }),
    ].join("\n");

    const out = parseAntigravityTranscript(lines, [
      { id: "t1", startedAt: "2026-12-01T12:00:00.000Z", endedAt: "2026-12-01T12:00:10.000Z" },
    ]);

    expect(out).toEqual({
      holder: { model: "gemini-3-flash", runtime: "antigravity" },
      turns: [
        {
          id: "t1",
          readings: {
            usd: roundUsd((1_000 * 0.5 + 200 * 0.05 + 400 * 3) / 1_000_000),
            "tokens.input": 1_000,
            "tokens.output": 400,
            "tokens.cacheRead": 200,
          },
        },
      ],
    });
  });
});
