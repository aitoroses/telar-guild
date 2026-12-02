import { RunnerError, formatIsoUtc, parseIsoUtc } from "telar/spec";
import type { BbHolderOverlay } from "./bb-options.ts";
import { roundUsd } from "./usage-pricing.ts";

export const USAGE_READING_KEYS = [
  "usd",
  "tokens.input",
  "tokens.output",
  "tokens.cacheRead",
  "tokens.cacheWrite",
] as const;

export type UsageReadingKey = (typeof USAGE_READING_KEYS)[number];

export type BbUsageReadings = Partial<Readonly<Record<UsageReadingKey, number>>>;

export interface BbCompletedTurn {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly nativeUsd?: number | undefined;
  readonly nativeReadings?: BbUsageReadings | undefined;
  readonly nativeHolder?: BbHolderOverlay | undefined;
}

export interface BbTrailingNativeUsd {
  readonly seq?: number | undefined;
  readonly deltaUsd: number;
  readonly at?: string | undefined;
  readonly turnId?: string | undefined;
}

export interface BbTrailingNativeUsage {
  readonly turnId: string;
  readonly seq?: number | undefined;
  readonly at?: string | undefined;
  readonly readings?: BbUsageReadings | undefined;
  readonly holder?: BbHolderOverlay | undefined;
}

export interface BbCompletedTurnsResult {
  readonly turns: readonly BbCompletedTurn[];
  readonly lastSeq?: number | undefined;
  readonly lastCumulativeUsd?: number | undefined;
  readonly trailingNativeUsdEvents?: readonly BbTrailingNativeUsd[] | undefined;
  readonly trailingNativeUsageEvents?: readonly BbTrailingNativeUsage[] | undefined;
  readonly streamCumulativeUsd?: number | undefined;
}

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (o: Rec, k: string): string | undefined =>
  typeof o[k] === "string" && o[k].trim().length > 0 ? o[k] : undefined;
const optNum = (o: Rec, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
};
const optNonNegNum = (o: Rec, k: string): number | undefined => {
  const v = optNum(o, k);
  return v !== undefined && v >= 0 ? v : undefined;
};

function firstNonNegNum(o: Rec, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const val = optNonNegNum(o, key);
    if (val !== undefined) return val;
  }
  return undefined;
}

function usdFromCostObj(cost: unknown): number | undefined {
  if (!isRec(cost) || cost["currency"] !== "USD") return undefined;
  return optNonNegNum(cost, "amount");
}

function toIsoUtc(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return formatIsoUtc(Math.trunc(value));
  }
  if (typeof value === "string" && value.length > 0) {
    const ms = parseIsoUtc(value);
    if (ms !== undefined) return formatIsoUtc(ms);
  }
  return undefined;
}

function scopeTurnId(event: Rec): string | undefined {
  const scope = event["scope"];
  return isRec(scope) ? optStr(scope, "turnId") : undefined;
}

function contextWindowUsd(event: Rec): number | undefined {
  const data = event["data"];
  if (!isRec(data)) return undefined;
  const usage = data["contextWindowUsage"];
  if (!isRec(usage)) return undefined;
  return usdFromCostObj(usage["cost"]);
}

function extractNativeTurnUsage(event: Rec): {
  readonly readings?: BbUsageReadings | undefined;
  readonly holder?: BbHolderOverlay | undefined;
} {
  const data = event["data"];
  if (!isRec(data)) return {};
  const out: Partial<Record<UsageReadingKey, number>> = {};

  const topCostUsd = usdFromCostObj(data["cost"]);
  if (topCostUsd !== undefined) out["usd"] = topCostUsd;

  const usage = isRec(data["usage"]) ? data["usage"] : undefined;
  if (usage !== undefined) {
    const input = firstNonNegNum(usage, ["inputTokens", "input_tokens", "input"]);
    const output = firstNonNegNum(usage, ["outputTokens", "output_tokens", "output"]);
    const cacheRead = firstNonNegNum(usage, [
      "cacheReadTokens",
      "cache_read_tokens",
      "cache_read_input_tokens",
      "cachedInputTokens",
      "cached_input_tokens",
      "cacheRead",
    ]);
    const cacheWrite = firstNonNegNum(usage, [
      "cacheWriteTokens",
      "cache_write_tokens",
      "cache_creation_input_tokens",
      "cacheWrite",
    ]);
    const usageUsd =
      firstNonNegNum(usage, ["usd", "costUsd", "cost_usd"]) ?? usdFromCostObj(usage["cost"]);
    if (input !== undefined) out["tokens.input"] = input;
    if (output !== undefined) out["tokens.output"] = output;
    if (cacheRead !== undefined) out["tokens.cacheRead"] = cacheRead;
    if (cacheWrite !== undefined) out["tokens.cacheWrite"] = cacheWrite;
    if (usageUsd !== undefined) out["usd"] = usageUsd;
  }

  if (isRec(data["readings"])) {
    const rawReadings = data["readings"];
    for (const key of USAGE_READING_KEYS) {
      const val = optNonNegNum(rawReadings, key);
      if (val !== undefined) out[key] = val;
    }
  }

  const model = optStr(data, "model") ?? (usage !== undefined ? optStr(usage, "model") : undefined);
  const account = optStr(data, "account");
  const runtime = optStr(data, "runtime");
  const holder: BbHolderOverlay | undefined =
    model !== undefined || account !== undefined || runtime !== undefined
      ? {
          ...(model !== undefined ? { model } : {}),
          ...(account !== undefined ? { account } : {}),
          ...(runtime !== undefined ? { runtime } : {}),
        }
      : undefined;

  return {
    ...(Object.keys(out).length > 0 ? { readings: out } : {}),
    ...(holder !== undefined ? { holder } : {}),
  };
}

export function hasCompleteNativeReadings(readings: BbUsageReadings | undefined): boolean {
  return (
    readings?.usd !== undefined &&
    readings["tokens.input"] !== undefined &&
    readings["tokens.output"] !== undefined
  );
}

interface CompletedTurnDraft {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly turnDelta: number;
}

export function parseBbCompletedTurns(
  stdout: string,
  initialCumulativeUsd = 0,
  afterSeq?: number,
): BbCompletedTurnsResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new RunnerError("RUNNER_ERROR", `bb thread log returned invalid JSON: ${String(err)}`);
  }
  const rawEvents: readonly unknown[] | undefined = Array.isArray(parsed)
    ? parsed
    : isRec(parsed) && Array.isArray(parsed["events"])
      ? parsed["events"]
      : undefined;
  if (rawEvents === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb thread log did not return a JSON event array");
  }

  const completedIds = new Set<string>();
  for (const item of rawEvents) {
    if (!isRec(item) || optStr(item, "type") !== "turn/completed") continue;
    const turnId = scopeTurnId(item);
    if (turnId !== undefined) completedIds.add(turnId);
  }
  let pendingStartMinSeq: number | undefined;
  for (const item of rawEvents) {
    if (!isRec(item) || optStr(item, "type") !== "turn/started") continue;
    const seq = optNum(item, "seq");
    const turnId = scopeTurnId(item);
    if (seq === undefined || turnId === undefined) continue;
    if (afterSeq !== undefined && seq <= afterSeq) continue;
    if (!completedIds.has(turnId)) {
      pendingStartMinSeq =
        pendingStartMinSeq === undefined ? seq : Math.min(pendingStartMinSeq, seq);
    }
  }

  const batchCompletedIds = new Set<string>();
  let lastCompletedIndex = -1;
  for (let i = 0; i < rawEvents.length; i++) {
    const item = rawEvents[i];
    if (!isRec(item) || optStr(item, "type") !== "turn/completed") continue;
    const seq = optNum(item, "seq");
    if (pendingStartMinSeq !== undefined && seq !== undefined && seq >= pendingStartMinSeq) {
      continue;
    }
    if (afterSeq !== undefined && seq !== undefined && seq <= afterSeq) continue;
    const turnId = scopeTurnId(item);
    const endedAt = toIsoUtc(item["createdAt"]);
    if (turnId !== undefined && endedAt !== undefined) {
      batchCompletedIds.add(turnId);
      lastCompletedIndex = i;
    }
  }

  const starts = new Map<string, string>();
  const pendingByTurn = new Map<string, number>();
  const nativeReadingsByTurn = new Map<string, BbUsageReadings>();
  const nativeHolderByTurn = new Map<string, BbHolderOverlay>();
  const trailingUsageByTurn = new Map<string, BbTrailingNativeUsage>();
  const completedDrafts: CompletedTurnDraft[] = [];
  const trailingNativeUsdEvents: BbTrailingNativeUsd[] = [];
  const seenCompleted = new Set<string>();
  let streamUsd = initialCumulativeUsd;
  let turnConsumedUsd = initialCumulativeUsd;
  let pendingUnscoped = 0;
  let lastSeq: number | undefined;

  const mergeNative = (turnId: string, event: Rec): void => {
    const extracted = extractNativeTurnUsage(event);
    if (extracted.readings !== undefined) {
      nativeReadingsByTurn.set(turnId, {
        ...nativeReadingsByTurn.get(turnId),
        ...extracted.readings,
      });
    }
    if (extracted.holder !== undefined) {
      nativeHolderByTurn.set(turnId, {
        ...nativeHolderByTurn.get(turnId),
        ...extracted.holder,
      });
    }
  };

  for (let i = 0; i < rawEvents.length; i++) {
    const item = rawEvents[i];
    if (!isRec(item)) continue;
    const seq = optNum(item, "seq");
    if (pendingStartMinSeq !== undefined && seq !== undefined && seq >= pendingStartMinSeq) {
      continue;
    }
    const type = optStr(item, "type");
    if (seq !== undefined) {
      lastSeq = lastSeq === undefined ? seq : Math.max(lastSeq, seq);
    }
    const turnId = scopeTurnId(item);
    if (type === "turn/started") {
      const at = toIsoUtc(item["createdAt"]);
      if (turnId !== undefined && at !== undefined && !starts.has(turnId)) {
        starts.set(turnId, at);
      }
    } else if (type === "turn/usage") {
      if (turnId === undefined) continue;
      if (batchCompletedIds.has(turnId)) {
        mergeNative(turnId, item);
      } else if (afterSeq === undefined || seq === undefined || seq > afterSeq) {
        const extracted = extractNativeTurnUsage(item);
        if (extracted.readings !== undefined || extracted.holder !== undefined) {
          const prev = trailingUsageByTurn.get(turnId);
          const at = toIsoUtc(item["createdAt"]) ?? prev?.at;
          const nextSeq =
            seq !== undefined
              ? prev?.seq !== undefined
                ? Math.max(prev.seq, seq)
                : seq
              : prev?.seq;
          const mergedReadings: BbUsageReadings | undefined =
            prev?.readings !== undefined || extracted.readings !== undefined
              ? { ...prev?.readings, ...extracted.readings }
              : undefined;
          const mergedHolder: BbHolderOverlay | undefined =
            prev?.holder !== undefined || extracted.holder !== undefined
              ? { ...prev?.holder, ...extracted.holder }
              : undefined;
          trailingUsageByTurn.set(turnId, {
            turnId,
            ...(nextSeq !== undefined ? { seq: nextSeq } : {}),
            ...(at !== undefined ? { at } : {}),
            ...(mergedReadings !== undefined ? { readings: mergedReadings } : {}),
            ...(mergedHolder !== undefined ? { holder: mergedHolder } : {}),
          });
        }
      }
    } else if (type === "thread/contextWindowUsage/updated") {
      const usd = contextWindowUsd(item);
      if (usd !== undefined && usd > streamUsd) {
        const deltaUsd = roundUsd(usd - streamUsd);
        streamUsd = usd;
        if (turnId !== undefined) {
          if (batchCompletedIds.has(turnId) && !seenCompleted.has(turnId)) {
            pendingByTurn.set(turnId, roundUsd((pendingByTurn.get(turnId) ?? 0) + deltaUsd));
          } else {
            const at = toIsoUtc(item["createdAt"]);
            trailingNativeUsdEvents.push({
              deltaUsd,
              ...(seq !== undefined ? { seq } : {}),
              ...(at !== undefined ? { at } : {}),
              turnId,
            });
          }
        } else if (i < lastCompletedIndex) {
          pendingUnscoped = roundUsd(pendingUnscoped + deltaUsd);
        } else {
          const at = toIsoUtc(item["createdAt"]);
          trailingNativeUsdEvents.push({
            deltaUsd,
            ...(seq !== undefined ? { seq } : {}),
            ...(at !== undefined ? { at } : {}),
          });
        }
      }
    } else if (type === "turn/completed") {
      if (afterSeq !== undefined && seq !== undefined && seq <= afterSeq) continue;
      const endedAt = toIsoUtc(item["createdAt"]);
      if (turnId !== undefined && endedAt !== undefined && !seenCompleted.has(turnId)) {
        seenCompleted.add(turnId);
        mergeNative(turnId, item);
        const turnDelta = roundUsd((pendingByTurn.get(turnId) ?? 0) + pendingUnscoped);
        pendingByTurn.delete(turnId);
        pendingUnscoped = 0;
        if (turnDelta > 0) {
          turnConsumedUsd = roundUsd(turnConsumedUsd + turnDelta);
        }
        completedDrafts.push({
          id: turnId,
          startedAt: starts.get(turnId) ?? endedAt,
          endedAt,
          turnDelta,
        });
      }
    }
  }

  const turns: BbCompletedTurn[] = completedDrafts.map((draft) => {
    const nativeReadings = nativeReadingsByTurn.get(draft.id);
    const nativeHolder = nativeHolderByTurn.get(draft.id);
    const nativeUsd =
      draft.turnDelta > 0 && nativeReadings?.usd === undefined ? draft.turnDelta : undefined;
    return {
      id: draft.id,
      startedAt: draft.startedAt,
      endedAt: draft.endedAt,
      ...(nativeUsd !== undefined ? { nativeUsd } : {}),
      ...(nativeReadings !== undefined ? { nativeReadings } : {}),
      ...(nativeHolder !== undefined ? { nativeHolder } : {}),
    };
  });
  const trailingNativeUsageEvents = Array.from(trailingUsageByTurn.values());

  return {
    turns,
    ...(lastSeq !== undefined ? { lastSeq } : {}),
    ...(turnConsumedUsd > 0 ? { lastCumulativeUsd: turnConsumedUsd } : {}),
    ...(trailingNativeUsdEvents.length > 0 ? { trailingNativeUsdEvents } : {}),
    ...(trailingNativeUsageEvents.length > 0 ? { trailingNativeUsageEvents } : {}),
    ...(streamUsd > 0 ? { streamCumulativeUsd: streamUsd } : {}),
  };
}
