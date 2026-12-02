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

export interface AttributionContext {
  readonly defaultRuntime?: string | undefined;
  readonly fallbackModel?: string | undefined;
  readonly contextTurns?: readonly UsageTurnWindow[] | undefined;
  readonly providerTurnOrigins?: ReadonlyMap<string, number> | undefined;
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

export function recordTurnOrigin(
  origins: Map<string, number>,
  turnId: string | undefined,
  timestampMs: number | undefined,
): void {
  if (turnId === undefined || timestampMs === undefined) return;
  const prev = origins.get(turnId);
  if (prev === undefined || timestampMs < prev) origins.set(turnId, timestampMs);
}

interface ResolvedWindow {
  readonly id: string;
  readonly requested: boolean;
  readonly startMs: number;
  readonly endMs: number;
  readonly effectiveEndMs: number;
}

function buildWindows(
  turns: readonly UsageTurnWindow[],
  contextTurns: readonly UsageTurnWindow[] | undefined,
): readonly ResolvedWindow[] {
  const seen = new Set<string>();
  const parsed: {
    readonly id: string;
    readonly requested: boolean;
    readonly startMs: number;
    readonly endMs: number;
  }[] = [];
  const push = (t: UsageTurnWindow, requested: boolean): void => {
    if (seen.has(t.id)) return;
    const startMs = parseTimestampMs(t.startedAt);
    const endMs = parseTimestampMs(t.endedAt);
    if (startMs === undefined || endMs === undefined) return;
    seen.add(t.id);
    parsed.push({ id: t.id, requested, startMs, endMs: Math.max(startMs, endMs) });
  };
  for (const t of turns) push(t, true);
  for (const t of contextTurns ?? []) push(t, false);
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
  contextIds: ReadonlySet<string>,
  windows: readonly ResolvedWindow[],
  turnOrigins: ReadonlyMap<string, number>,
): string | undefined {
  if (ev.turnId !== undefined) {
    if (requestedIds.has(ev.turnId)) return ev.turnId;
    if (contextIds.has(ev.turnId)) return undefined;
  }
  const anchorTs =
    ev.turnId !== undefined ? (turnOrigins.get(ev.turnId) ?? ev.timestampMs) : ev.timestampMs;
  if (anchorTs === undefined) return undefined;
  for (const win of windows) {
    if (anchorTs >= win.startMs && anchorTs <= win.effectiveEndMs) {
      return win.requested ? win.id : undefined;
    }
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
  ctx?: AttributionContext,
): UsageCommandOutput {
  if (turns.length === 0) return {};
  const requestedIds = new Set(turns.map((t) => t.id));
  const contextIds = new Set(
    (ctx?.contextTurns ?? []).map((t) => t.id).filter((id) => !requestedIds.has(id)),
  );
  const windows = buildWindows(turns, ctx?.contextTurns);
  const turnOrigins = new Map<string, number>(ctx?.providerTurnOrigins);
  for (const ev of events) {
    recordTurnOrigin(turnOrigins, ev.turnId, ev.timestampMs);
  }

  const byTurn = new Map<string, TurnAccumulator>();
  let holderModel: string | undefined = ctx?.fallbackModel;
  let holderAccount: string | undefined;
  let holderRuntime: string | undefined = ctx?.defaultRuntime;

  for (const ev of events) {
    if (ev.model !== undefined) holderModel = ev.model;
    if (ev.account !== undefined) holderAccount = ev.account;
    if (ev.runtime !== undefined) holderRuntime = ev.runtime;

    const turnId = matchWindow(ev, requestedIds, contextIds, windows, turnOrigins);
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
