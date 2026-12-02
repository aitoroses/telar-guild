import type { BbHolderOverlay } from "./bb-options.ts";
import type { UsageReadingKey } from "./bb-turns.ts";
import type { UsageCommandOutput, UsageCommandTurnOutput, UsageTurnWindow } from "./bb-usage.ts";
import { calculateUsageUsd, roundUsd, type UsageTokenCounts } from "./usage-pricing.ts";

const FLUSH_GRACE_MS = 2_000;

export interface ParsedUsageEvent {
  readonly timestampMs?: number | undefined;
  readonly turnId?: string | undefined;
  readonly model?: string | undefined;
  readonly account?: string | undefined;
  readonly runtime?: string | undefined;
  readonly tokens: UsageTokenCounts;
  readonly directUsd?: number | undefined;
}

export type JsonRecord = Readonly<Record<string, unknown>>;

export const isJsonRecord = (v: unknown): v is JsonRecord =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const optNonEmptyStr = (o: JsonRecord, k: string): string | undefined => {
  const v = o[k];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
};

export const optNonNegNum = (o: JsonRecord, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
};

export function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value > 0 && value < 1e11 ? Math.trunc(value * 1000) : Math.trunc(value);
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
}

export function usdFromCost(value: unknown): number | undefined {
  if (!isJsonRecord(value) || value["currency"] !== "USD") return undefined;
  return optNonNegNum(value, "amount");
}

export function parseJsonLines(content: string): readonly JsonRecord[] {
  const records: JsonRecord[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isJsonRecord(parsed)) records.push(parsed);
    } catch {
      continue;
    }
  }
  return records;
}

interface ResolvedWindow {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly effectiveEndMs: number;
}

function buildWindows(turns: readonly UsageTurnWindow[]): readonly ResolvedWindow[] {
  const parsed: { readonly id: string; readonly startMs: number; readonly endMs: number }[] = [];
  for (const t of turns) {
    const startMs = parseTimestampMs(t.startedAt);
    const endMs = parseTimestampMs(t.endedAt);
    if (startMs === undefined || endMs === undefined) continue;
    parsed.push({ id: t.id, startMs, endMs: Math.max(startMs, endMs) });
  }
  parsed.sort((a, b) => a.startMs - b.startMs);
  return parsed.map((win, idx) => {
    const next = parsed[idx + 1];
    const graceEnd = win.endMs + FLUSH_GRACE_MS;
    const effectiveEndMs =
      next !== undefined && next.startMs > win.startMs
        ? Math.min(graceEnd, next.startMs - 1)
        : graceEnd;
    return { ...win, effectiveEndMs };
  });
}

function matchWindow(
  ev: ParsedUsageEvent,
  requestedIds: ReadonlySet<string>,
  windows: readonly ResolvedWindow[],
): string | undefined {
  if (ev.turnId !== undefined) {
    return requestedIds.has(ev.turnId) ? ev.turnId : undefined;
  }
  const ts = ev.timestampMs;
  if (ts === undefined) return undefined;
  for (const win of windows) {
    if (ts >= win.startMs && ts <= win.effectiveEndMs) return win.id;
  }
  return undefined;
}

interface TurnAccumulator {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  usdSum: number;
  hasUsd: boolean;
  hasUnknownUsd: boolean;
}

function addToken(cur: number | undefined, delta: number | undefined): number | undefined {
  if (delta === undefined) return cur;
  return (cur ?? 0) + delta;
}

export function attributeUsageEvents(
  events: readonly ParsedUsageEvent[],
  turns: readonly UsageTurnWindow[],
  defaultRuntime?: string,
  fallbackModel?: string,
): UsageCommandOutput {
  if (turns.length === 0) return {};
  const requestedIds = new Set(turns.map((t) => t.id));
  const windows = buildWindows(turns);
  const byTurn = new Map<string, TurnAccumulator>();

  let holderModel: string | undefined = fallbackModel;
  let holderAccount: string | undefined;
  let holderRuntime: string | undefined = defaultRuntime;

  for (const ev of events) {
    if (ev.model !== undefined) holderModel = ev.model;
    if (ev.account !== undefined) holderAccount = ev.account;
    if (ev.runtime !== undefined) holderRuntime = ev.runtime;

    const turnId = matchWindow(ev, requestedIds, windows);
    if (turnId === undefined) continue;

    let acc = byTurn.get(turnId);
    if (acc === undefined) {
      acc = { usdSum: 0, hasUsd: false, hasUnknownUsd: false };
      byTurn.set(turnId, acc);
    }

    const totalCacheWrite =
      ev.tokens.cacheWrite !== undefined ||
      ev.tokens.cacheWrite5m !== undefined ||
      ev.tokens.cacheWrite1h !== undefined
        ? Math.max(
            ev.tokens.cacheWrite ?? 0,
            (ev.tokens.cacheWrite5m ?? 0) + (ev.tokens.cacheWrite1h ?? 0),
          )
        : undefined;

    const nextInput = addToken(acc.input, ev.tokens.input);
    if (nextInput !== undefined) acc.input = nextInput;
    const nextOutput = addToken(acc.output, ev.tokens.output);
    if (nextOutput !== undefined) acc.output = nextOutput;
    const nextCacheRead = addToken(acc.cacheRead, ev.tokens.cacheRead);
    if (nextCacheRead !== undefined) acc.cacheRead = nextCacheRead;
    const nextCacheWrite = addToken(acc.cacheWrite, totalCacheWrite);
    if (nextCacheWrite !== undefined) acc.cacheWrite = nextCacheWrite;

    const evUsd = ev.directUsd ?? calculateUsageUsd(ev.model, ev.tokens);
    if (evUsd !== undefined) {
      acc.usdSum = roundUsd(acc.usdSum + evUsd);
      acc.hasUsd = true;
    } else {
      acc.hasUnknownUsd = true;
    }
  }

  const turnOutputs: UsageCommandTurnOutput[] = [];
  for (const turn of turns) {
    const acc = byTurn.get(turn.id);
    if (acc === undefined) continue;
    const readings: Partial<Record<UsageReadingKey, number>> = {};
    if (acc.hasUsd && !acc.hasUnknownUsd) readings["usd"] = acc.usdSum;
    if (acc.input !== undefined) readings["tokens.input"] = acc.input;
    if (acc.output !== undefined) readings["tokens.output"] = acc.output;
    if (acc.cacheRead !== undefined) readings["tokens.cacheRead"] = acc.cacheRead;
    if (acc.cacheWrite !== undefined) readings["tokens.cacheWrite"] = acc.cacheWrite;
    if (Object.keys(readings).length > 0) {
      turnOutputs.push({ id: turn.id, readings });
    }
  }

  const holder: BbHolderOverlay | undefined =
    holderModel !== undefined || holderAccount !== undefined || holderRuntime !== undefined
      ? {
          ...(holderModel !== undefined ? { model: holderModel } : {}),
          ...(holderAccount !== undefined ? { account: holderAccount } : {}),
          ...(holderRuntime !== undefined ? { runtime: holderRuntime } : {}),
        }
      : undefined;

  return {
    ...(holder !== undefined && (turnOutputs.length > 0 || holderModel !== undefined)
      ? { holder }
      : {}),
    ...(turnOutputs.length > 0 ? { turns: turnOutputs } : {}),
  };
}
