import type { UsageCommandOutput, UsageTurnWindow } from "./bb-usage.ts";
import {
  attributeUsageEvents,
  isJsonRecord,
  optNonEmptyStr,
  optNonNegNum,
  parseJsonLines,
  parseTimestampMs,
  recordTurnOrigin,
  usdFromCost,
  type JsonRecord,
  type ParsedUsageEvent,
} from "./usage-attribution.ts";
import type { UsageTokenCounts } from "./usage-pricing.ts";

function mergeCounter(prev: number | undefined, next: number | undefined): number | undefined {
  if (prev === undefined) return next;
  if (next === undefined) return prev;
  return Math.max(prev, next);
}

function mergeTokenCounts(
  prev: UsageTokenCounts | undefined,
  next: UsageTokenCounts,
): UsageTokenCounts {
  if (prev === undefined) return next;
  const input = mergeCounter(prev.input, next.input);
  const output = mergeCounter(prev.output, next.output);
  const cacheRead = mergeCounter(prev.cacheRead, next.cacheRead);
  const cacheWrite = mergeCounter(prev.cacheWrite, next.cacheWrite);
  const cacheWrite5m = mergeCounter(prev.cacheWrite5m, next.cacheWrite5m);
  const cacheWrite1h = mergeCounter(prev.cacheWrite1h, next.cacheWrite1h);
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(cacheRead !== undefined ? { cacheRead } : {}),
    ...(cacheWrite !== undefined ? { cacheWrite } : {}),
    ...(cacheWrite5m !== undefined ? { cacheWrite5m } : {}),
    ...(cacheWrite1h !== undefined ? { cacheWrite1h } : {}),
  };
}

export function parseClaudeTranscript(
  content: string,
  turns: readonly UsageTurnWindow[],
  contextTurns?: readonly UsageTurnWindow[],
): UsageCommandOutput {
  const records = parseJsonLines(content);
  const providerTurnOrigins = new Map<string, number>();
  const byMessageId = new Map<string, ParsedUsageEvent>();
  const orderedKeys: string[] = [];
  let anonIndex = 0;

  for (const entry of records) {
    const entryTurnId = optNonEmptyStr(entry, "turnId") ?? optNonEmptyStr(entry, "turn_id");
    const entryTs = parseTimestampMs(entry["timestamp"]);
    recordTurnOrigin(providerTurnOrigins, entryTurnId, entryTs);

    if (optNonEmptyStr(entry, "type") !== "assistant") continue;
    const message = entry["message"];
    if (!isJsonRecord(message) || !isJsonRecord(message["usage"])) continue;
    const usage = message["usage"];
    const input = optNonNegNum(usage, "input_tokens");
    const output = optNonNegNum(usage, "output_tokens");
    const cacheRead = optNonNegNum(usage, "cache_read_input_tokens");
    const cacheWrite = optNonNegNum(usage, "cache_creation_input_tokens");
    const cc = isJsonRecord(usage["cache_creation"]) ? usage["cache_creation"] : undefined;
    const cacheWrite5m =
      cc !== undefined ? optNonNegNum(cc, "ephemeral_5m_input_tokens") : undefined;
    const cacheWrite1h =
      cc !== undefined ? optNonNegNum(cc, "ephemeral_1h_input_tokens") : undefined;
    if (
      input === undefined &&
      output === undefined &&
      cacheRead === undefined &&
      cacheWrite === undefined &&
      cacheWrite5m === undefined &&
      cacheWrite1h === undefined
    ) {
      continue;
    }

    const msgId = optNonEmptyStr(message, "id");
    const key = msgId ?? `__anon_${anonIndex++}`;
    const prev = msgId !== undefined ? byMessageId.get(key) : undefined;
    if (prev === undefined) orderedKeys.push(key);

    const directUsd =
      optNonNegNum(entry, "costUSD") ?? optNonNegNum(entry, "cost_usd") ?? prev?.directUsd;
    const model = optNonEmptyStr(message, "model") ?? optNonEmptyStr(entry, "model") ?? prev?.model;
    const timestampMs = entryTs ?? prev?.timestampMs;
    const turnId = entryTurnId ?? prev?.turnId;

    byMessageId.set(key, {
      ...(timestampMs !== undefined ? { timestampMs } : {}),
      ...(turnId !== undefined ? { turnId } : {}),
      ...(model !== undefined ? { model } : {}),
      runtime: "claude-code",
      tokens: mergeTokenCounts(prev?.tokens, {
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(cacheRead !== undefined ? { cacheRead } : {}),
        ...(cacheWrite !== undefined ? { cacheWrite } : {}),
        ...(cacheWrite5m !== undefined ? { cacheWrite5m } : {}),
        ...(cacheWrite1h !== undefined ? { cacheWrite1h } : {}),
      }),
      ...(directUsd !== undefined ? { directUsd } : {}),
    });
  }

  const events: ParsedUsageEvent[] = [];
  for (const key of orderedKeys) {
    const ev = byMessageId.get(key);
    if (ev !== undefined) events.push(ev);
  }
  return attributeUsageEvents(events, turns, {
    defaultRuntime: "claude-code",
    contextTurns,
    providerTurnOrigins,
  });
}

interface CodexCumulative {
  readonly input: number;
  readonly cached: number;
  readonly output: number;
  readonly reasoning: number;
  readonly total: number;
}

function readCodexCumulative(raw: JsonRecord): CodexCumulative {
  return {
    input: optNonNegNum(raw, "input_tokens") ?? 0,
    cached: optNonNegNum(raw, "cached_input_tokens") ?? 0,
    output: optNonNegNum(raw, "output_tokens") ?? 0,
    reasoning: optNonNegNum(raw, "reasoning_output_tokens") ?? 0,
    total: optNonNegNum(raw, "total_tokens") ?? 0,
  };
}

function sameCodexSnapshot(a: CodexCumulative | undefined, b: CodexCumulative): boolean {
  return (
    a !== undefined &&
    a.input === b.input &&
    a.cached === b.cached &&
    a.output === b.output &&
    a.reasoning === b.reasoning &&
    a.total === b.total
  );
}

export function parseCodexTranscript(
  content: string,
  turns: readonly UsageTurnWindow[],
  contextTurns?: readonly UsageTurnWindow[],
): UsageCommandOutput {
  const records = parseJsonLines(content);
  const providerTurnOrigins = new Map<string, number>();
  const events: ParsedUsageEvent[] = [];
  let currentModel: string | undefined;
  let prevTotal: CodexCumulative | undefined;

  for (const entry of records) {
    const type = optNonEmptyStr(entry, "type");
    const payload = entry["payload"];
    if (!isJsonRecord(payload)) continue;

    const timestampMs = parseTimestampMs(entry["timestamp"]);
    const turnId =
      optNonEmptyStr(payload, "turn_id") ??
      optNonEmptyStr(payload, "turnId") ??
      optNonEmptyStr(entry, "turn_id") ??
      optNonEmptyStr(entry, "turnId");
    recordTurnOrigin(providerTurnOrigins, turnId, timestampMs);

    if (type === "session_meta" || type === "turn_context") {
      const model = optNonEmptyStr(payload, "model");
      if (model !== undefined) currentModel = model;
      continue;
    }
    if (type !== "event_msg" || optNonEmptyStr(payload, "type") !== "token_count") continue;

    const info = payload["info"];
    if (!isJsonRecord(info)) continue;

    const totalRaw = isJsonRecord(info["total_token_usage"])
      ? info["total_token_usage"]
      : undefined;
    const lastRaw = isJsonRecord(info["last_token_usage"]) ? info["last_token_usage"] : undefined;

    let rawInput: number | undefined;
    let rawCached: number | undefined;
    let rawOutput: number | undefined;

    if (totalRaw !== undefined) {
      const snap = readCodexCumulative(totalRaw);
      if (sameCodexSnapshot(prevTotal, snap)) continue;
      const base = prevTotal ?? { input: 0, cached: 0, output: 0, reasoning: 0, total: 0 };
      const deltaInput = Math.max(0, snap.input - base.input);
      const deltaCached = Math.max(0, snap.cached - base.cached);
      const deltaOutput = Math.max(0, snap.output - base.output);
      prevTotal = {
        input: Math.max(base.input, snap.input),
        cached: Math.max(base.cached, snap.cached),
        output: Math.max(base.output, snap.output),
        reasoning: Math.max(base.reasoning, snap.reasoning),
        total: Math.max(base.total, snap.total),
      };
      if (lastRaw !== undefined) {
        rawInput = optNonNegNum(lastRaw, "input_tokens");
        rawCached = optNonNegNum(lastRaw, "cached_input_tokens");
        rawOutput = optNonNegNum(lastRaw, "output_tokens");
      } else {
        rawInput = deltaInput;
        rawCached = totalRaw["cached_input_tokens"] !== undefined ? deltaCached : undefined;
        rawOutput = deltaOutput;
      }
    } else if (lastRaw !== undefined) {
      rawInput = optNonNegNum(lastRaw, "input_tokens");
      rawCached = optNonNegNum(lastRaw, "cached_input_tokens");
      rawOutput = optNonNegNum(lastRaw, "output_tokens");
    } else {
      continue;
    }

    if (rawInput === undefined && rawCached === undefined && rawOutput === undefined) continue;

    const nonCachedInput =
      rawInput !== undefined ? Math.max(0, rawInput - (rawCached ?? 0)) : undefined;
    const model = optNonEmptyStr(payload, "model") ?? currentModel;

    events.push({
      ...(timestampMs !== undefined ? { timestampMs } : {}),
      ...(turnId !== undefined ? { turnId } : {}),
      ...(model !== undefined ? { model } : {}),
      runtime: "codex",
      tokens: {
        ...(nonCachedInput !== undefined ? { input: nonCachedInput } : {}),
        ...(rawOutput !== undefined ? { output: rawOutput } : {}),
        ...(rawCached !== undefined ? { cacheRead: rawCached } : {}),
      },
    });
  }

  return attributeUsageEvents(events, turns, {
    defaultRuntime: "codex",
    fallbackModel: currentModel,
    contextTurns,
    providerTurnOrigins,
  });
}

function findNestedRec(entry: JsonRecord, key: string): JsonRecord | undefined {
  const direct = entry[key];
  if (isJsonRecord(direct)) return direct;
  for (const parentKey of ["response", "metadata", "data", "message"] as const) {
    const parent = entry[parentKey];
    if (isJsonRecord(parent) && isJsonRecord(parent[key])) return parent[key];
  }
  return undefined;
}

export function parseAntigravityTranscript(
  content: string,
  turns: readonly UsageTurnWindow[],
  contextTurns?: readonly UsageTurnWindow[],
): UsageCommandOutput {
  const records = parseJsonLines(content);
  const providerTurnOrigins = new Map<string, number>();
  const byId = new Map<string, ParsedUsageEvent>();
  const orderedKeys: string[] = [];
  let anonIndex = 0;

  for (const entry of records) {
    const entryTurnId = optNonEmptyStr(entry, "turnId") ?? optNonEmptyStr(entry, "turn_id");
    const entryTs = parseTimestampMs(
      entry["timestamp"] ?? entry["createdAt"] ?? entry["created_at"],
    );
    recordTurnOrigin(providerTurnOrigins, entryTurnId, entryTs);

    const um = findNestedRec(entry, "usageMetadata");
    const usage = um === undefined ? findNestedRec(entry, "usage") : undefined;
    if (um === undefined && usage === undefined) continue;

    let input: number | undefined;
    let output: number | undefined;
    let cacheRead: number | undefined;

    if (um !== undefined) {
      const prompt = optNonNegNum(um, "promptTokenCount");
      const cached = optNonNegNum(um, "cachedContentTokenCount");
      const candidates = optNonNegNum(um, "candidatesTokenCount");
      const thoughts = optNonNegNum(um, "thoughtsTokenCount");
      input = prompt !== undefined ? Math.max(0, prompt - (cached ?? 0)) : undefined;
      cacheRead = cached;
      output =
        candidates !== undefined || thoughts !== undefined
          ? (candidates ?? 0) + (thoughts ?? 0)
          : undefined;
    } else if (usage !== undefined) {
      const rawIn = optNonNegNum(usage, "inputTokens") ?? optNonNegNum(usage, "input_tokens");
      const rawOut = optNonNegNum(usage, "outputTokens") ?? optNonNegNum(usage, "output_tokens");
      const thoughts =
        optNonNegNum(usage, "thoughtsTokens") ?? optNonNegNum(usage, "thinking_tokens");
      cacheRead =
        optNonNegNum(usage, "cacheReadTokens") ?? optNonNegNum(usage, "cache_read_tokens");
      input = rawIn;
      output =
        rawOut !== undefined || thoughts !== undefined
          ? (rawOut ?? 0) + (thoughts ?? 0)
          : undefined;
    }

    if (input === undefined && output === undefined && cacheRead === undefined) continue;

    const dedupId =
      optNonEmptyStr(entry, "responseId") ??
      optNonEmptyStr(entry, "stepId") ??
      optNonEmptyStr(entry, "id");
    const key = dedupId ?? `__anon_${anonIndex++}`;
    const prev = dedupId !== undefined ? byId.get(key) : undefined;
    if (prev === undefined) orderedKeys.push(key);

    const response = isJsonRecord(entry["response"]) ? entry["response"] : undefined;
    const metadata = isJsonRecord(entry["metadata"]) ? entry["metadata"] : undefined;
    const data = isJsonRecord(entry["data"]) ? entry["data"] : undefined;
    const model =
      optNonEmptyStr(entry, "model") ??
      optNonEmptyStr(entry, "modelVersion") ??
      (response !== undefined
        ? (optNonEmptyStr(response, "modelVersion") ?? optNonEmptyStr(response, "model"))
        : undefined) ??
      (metadata !== undefined ? optNonEmptyStr(metadata, "model") : undefined) ??
      (data !== undefined ? optNonEmptyStr(data, "model") : undefined) ??
      prev?.model;
    const directUsd =
      usdFromCost(entry["cost"]) ??
      (data !== undefined ? usdFromCost(data["cost"]) : undefined) ??
      optNonNegNum(entry, "costUSD") ??
      optNonNegNum(entry, "usd") ??
      prev?.directUsd;
    const timestampMs = entryTs ?? prev?.timestampMs;
    const turnId = entryTurnId ?? prev?.turnId;

    byId.set(key, {
      ...(timestampMs !== undefined ? { timestampMs } : {}),
      ...(turnId !== undefined ? { turnId } : {}),
      ...(model !== undefined ? { model } : {}),
      runtime: "antigravity",
      tokens: mergeTokenCounts(prev?.tokens, {
        ...(input !== undefined ? { input } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(cacheRead !== undefined ? { cacheRead } : {}),
      }),
      ...(directUsd !== undefined ? { directUsd } : {}),
    });
  }

  const events: ParsedUsageEvent[] = [];
  for (const key of orderedKeys) {
    const ev = byId.get(key);
    if (ev !== undefined) events.push(ev);
  }
  return attributeUsageEvents(events, turns, {
    defaultRuntime: "antigravity",
    contextTurns,
    providerTurnOrigins,
  });
}
