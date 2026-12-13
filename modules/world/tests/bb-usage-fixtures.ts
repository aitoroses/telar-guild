import { parseBbShow, type TranscriptUsageEntry, type UsageTokens } from "../index.ts";

export const jsonl = (...items: readonly unknown[]): string =>
  items.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("\n");

export const ts = (hms: string): string => `2026-12-02T${hms}Z`;

export const turn = (
  id: string,
  s: string,
  e: string,
): { readonly id: string; readonly startedAt: string; readonly endedAt: string } => ({
  id,
  startedAt: ts(s),
  endedAt: ts(e),
});

export const tok = (i: number, o: number, r = 0, w5 = 0, w1 = 0): UsageTokens => ({
  input: i,
  output: o,
  cacheRead: r,
  cacheWrite5m: w5,
  cacheWrite1h: w1,
});

export const claudeMsg = (
  hms: string,
  id: string,
  model: string,
  usage: Record<string, unknown>,
): Readonly<Record<string, unknown>> => ({
  type: "assistant",
  timestamp: ts(hms),
  message: { id, model, usage },
});

export const codexCount = (
  hms: string,
  info: Record<string, unknown> | null,
): Readonly<Record<string, unknown>> => ({
  type: "event_msg",
  timestamp: ts(hms),
  payload: { type: "token_count", info },
});

export const cu = (
  input_tokens: number,
  output_tokens: number,
  cached_input_tokens = 0,
): Readonly<Record<string, number>> => ({
  input_tokens,
  cached_input_tokens,
  output_tokens,
});

export const mkEntry = (hms: string, model: string, t: UsageTokens): TranscriptUsageEntry => ({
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

export const mkShowReply = (thread: Record<string, unknown>, envPath?: string | null): string =>
  JSON.stringify({
    thread: { id: "thr_1", providerId: "acp-gpt6", updatedAt: 1_796_042_070_939, ...thread },
    ...(envPath !== undefined ? { environment: { id: "env_1", path: envPath } } : {}),
  });

export const showReply = (
  t: Record<string, unknown>,
  p?: string | null,
): ReturnType<typeof parseBbShow> => parseBbShow(mkShowReply(t, p), "fb");
