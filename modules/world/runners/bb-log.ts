import { RunnerError, formatIsoUtc, parseIsoUtc } from "telar/spec";
import { isRec, optNum, optStr, type Rec } from "./bb-cli.ts";

export interface BbNativeTurnUsage {
  readonly readings: Readonly<Record<string, number>>;
  readonly model?: string | undefined;
  readonly speed?: string | undefined;
  readonly account?: string | undefined;
  readonly runtime?: string | undefined;
}

export interface BbCompletedTurn {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly nativeUsd?: number | undefined;
  readonly nativeUsage?: BbNativeTurnUsage | undefined;
}

export interface BbTrailingNativeUsd {
  readonly seq?: number | undefined;
  readonly deltaUsd: number;
  readonly at?: string | undefined;
  readonly turnId?: string | undefined;
}

export interface BbCompletedTurnsResult {
  readonly turns: readonly BbCompletedTurn[];
  readonly lastSeq?: number | undefined;
  readonly lastCumulativeUsd?: number | undefined;
  readonly trailingNativeUsdEvents?: readonly BbTrailingNativeUsd[] | undefined;
  readonly streamCumulativeUsd?: number | undefined;
  readonly providerThreadId?: string | undefined;
  readonly transcriptHome?: string | undefined;
  readonly executionModel?: string | undefined;
}

const words = (s: string): readonly string[] => s.split(" ");
const HOME_KEYS = words("CLAUDE_CONFIG_DIR CODEX_HOME ANTIGRAVITY_HOME");
const HOME_KEY_SET: ReadonlySet<string> = new Set(HOME_KEYS);
const USAGE_KEYS = words("usage turnUsage metrics readings");

const INPUT_KEYS = words("tokens.input inputTokens input_tokens promptTokens prompt_tokens");
const TOK_IN_KEYS = words("input inputTokens input_tokens prompt promptTokens prompt_tokens");
const OUTPUT_KEYS = words(
  "tokens.output outputTokens output_tokens completionTokens completion_tokens",
);
const TOK_OUT_KEYS = words(
  "output outputTokens output_tokens completion completionTokens completion_tokens",
);
const CACHE_READ_KEYS = words(
  "tokens.cacheRead tokens.cache_read cacheReadTokens cache_read_tokens cacheReadInputTokens cache_read_input_tokens cachedInputTokens cached_input_tokens cacheRead cache_read",
);
const CACHE_WRITE_KEYS = words(
  "tokens.cacheWrite tokens.cache_write cacheWriteTokens cache_write_tokens cacheCreationInputTokens cache_creation_input_tokens cacheCreationTokens cache_creation_tokens cacheWrite cache_write",
);
const WRITE_5M_KEYS = words(
  "cacheWrite5m cache_write_5m ephemeral_5m_input_tokens ephemeral5mInputTokens",
);
const WRITE_1H_KEYS = words(
  "cacheWrite1h cache_write_1h ephemeral_1h_input_tokens ephemeral1hInputTokens",
);
const USD_KEYS = words("usd costUsd cost_usd totalCostUsd total_cost_usd");
const COST_AMOUNT_KEYS = words("amount usd total totalUsd total_usd");

const roundUsd = (n: number): number => Number(n.toFixed(10));
const optRec = (o: Rec, k: string): Rec | undefined => (isRec(o[k]) ? o[k] : undefined);

function toIsoUtc(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return formatIsoUtc(Math.trunc(value));
  if (typeof value === "string" && value.length > 0) {
    const ms = parseIsoUtc(value);
    if (ms !== undefined) return formatIsoUtc(ms);
  }
  return undefined;
}

const scopeTurnId = (event: Rec): string | undefined => {
  const scope = optRec(event, "scope");
  return scope !== undefined ? optStr(scope, "turnId") : undefined;
};

const eventTurnId = (event: Rec): string | undefined =>
  scopeTurnId(event) ?? (isRec(event["data"]) ? optStr(event["data"], "turnId") : undefined);

const isNonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isNonNegNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

function pickVal<T>(
  sources: readonly (Rec | undefined)[],
  keys: readonly string[],
  check: (v: unknown) => v is T,
): T | undefined {
  for (const src of sources) {
    if (src === undefined) continue;
    for (const k of keys) {
      const v = src[k];
      if (check(v)) return v;
    }
  }
  return undefined;
}

const pickStr = (s: readonly (Rec | undefined)[], k: readonly string[]): string | undefined =>
  pickVal(s, k, isNonEmptyStr);
const pickNum = (s: readonly (Rec | undefined)[], k: readonly string[]): number | undefined =>
  pickVal(s, k, isNonNegNum);

function contextWindowUsd(event: Rec): number | undefined {
  const data = optRec(event, "data");
  const usage = data !== undefined ? optRec(data, "contextWindowUsage") : undefined;
  const cost = usage !== undefined ? optRec(usage, "cost") : undefined;
  if (cost === undefined || cost["currency"] !== "USD") return undefined;
  const amount = optNum(cost, "amount");
  return amount !== undefined && amount >= 0 ? amount : undefined;
}

function extractTranscriptHome(data: Rec): string | undefined {
  if (Array.isArray(data["entries"])) {
    for (const entry of data["entries"]) {
      if (!isRec(entry)) continue;
      const name = pickStr([entry], ["name", "key"]);
      if (name !== undefined && HOME_KEY_SET.has(name)) {
        const val = pickStr([entry], ["value"]);
        if (val !== undefined) return val;
      }
    }
  }
  return pickStr(
    [optRec(data, "env"), optRec(data, "resolved"), optRec(data, "environment"), data],
    HOME_KEYS,
  );
}

function extractUsd(src: Rec): number | undefined {
  const direct = pickNum([src], USD_KEYS);
  if (direct !== undefined) return roundUsd(direct);
  const cost = optRec(src, "cost");
  if (cost === undefined) return undefined;
  const currency = pickStr([cost], ["currency"]);
  if (currency !== undefined && currency.toUpperCase() !== "USD") return undefined;
  const amount = pickNum([cost], COST_AMOUNT_KEYS);
  return amount !== undefined ? roundUsd(amount) : undefined;
}

function extractReadings(src: Rec): Record<string, number> {
  const rObj = optRec(src, "readings");
  const tObj = optRec(src, "tokens");
  const ccObj = optRec(src, "cacheCreation") ?? optRec(src, "cache_creation");
  const input =
    pickNum([rObj, src], INPUT_KEYS) ?? pickNum([tObj], TOK_IN_KEYS) ?? pickNum([src], ["input"]);
  const output =
    pickNum([rObj, src], OUTPUT_KEYS) ??
    pickNum([tObj], TOK_OUT_KEYS) ??
    pickNum([src], ["output"]);
  const cacheRead = pickNum([rObj, src, tObj], CACHE_READ_KEYS) ?? pickNum([tObj], ["cached"]);
  let cacheWrite = pickNum([rObj, src, tObj], CACHE_WRITE_KEYS);
  if (cacheWrite === undefined) {
    const w5 = pickNum([tObj, ccObj, src], WRITE_5M_KEYS);
    const w1 = pickNum([tObj, ccObj, src], WRITE_1H_KEYS);
    if (w5 !== undefined || w1 !== undefined) cacheWrite = (w5 ?? 0) + (w1 ?? 0);
  }
  const usd = (rObj !== undefined ? extractUsd(rObj) : undefined) ?? extractUsd(src);
  return {
    ...(input !== undefined ? { "tokens.input": input } : {}),
    ...(output !== undefined ? { "tokens.output": output } : {}),
    ...(cacheRead !== undefined ? { "tokens.cacheRead": cacheRead } : {}),
    ...(cacheWrite !== undefined ? { "tokens.cacheWrite": cacheWrite } : {}),
    ...(usd !== undefined ? { usd } : {}),
  };
}

function extractNativeTurnUsage(data: Rec, allowDataRoot: boolean): BbNativeTurnUsage | undefined {
  const containers = USAGE_KEYS.map((k) => optRec(data, k)).filter(
    (c): c is Rec => c !== undefined,
  );
  if (allowDataRoot || isRec(data["tokens"]) || isRec(data["cost"])) containers.push(data);
  if (containers.length === 0) return undefined;
  const readings: Record<string, number> = {};
  for (const c of containers) {
    for (const [k, v] of Object.entries(extractReadings(c))) {
      if (readings[k] === undefined) readings[k] = v;
    }
  }
  if (readings["usd"] === undefined) {
    const topUsd = extractUsd(data);
    if (topUsd !== undefined) readings["usd"] = topUsd;
  }
  if (Object.keys(readings).length === 0) return undefined;
  const meta: readonly Rec[] = [...containers, data];
  const model =
    pickStr(meta, ["model", "modelId", "model_id"]) ??
    pickStr([optRec(data, "execution")], ["model"]);
  const speed = pickStr(meta, ["speed", "serviceTier", "service_tier"]);
  const account = pickStr(meta, ["account", "accountId", "account_id"]);
  const runtime = pickStr(meta, ["runtime"]);
  return {
    readings,
    ...(model !== undefined ? { model } : {}),
    ...(speed !== undefined ? { speed } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(runtime !== undefined ? { runtime } : {}),
  };
}

function mergeNativeUsage(
  prev: BbNativeTurnUsage | undefined,
  next: BbNativeTurnUsage | undefined,
): BbNativeTurnUsage | undefined {
  if (prev === undefined || next === undefined) return next ?? prev;
  return {
    ...prev,
    ...next,
    readings: { ...prev.readings, ...next.readings },
  };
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
    if (pendingStartMinSeq !== undefined && seq !== undefined && seq >= pendingStartMinSeq)
      continue;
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
  const nativeUsageByTurn = new Map<string, BbNativeTurnUsage>();
  const turns: BbCompletedTurn[] = [];
  const trailingNativeUsdEvents: BbTrailingNativeUsd[] = [];
  const seenCompleted = new Set<string>();
  let streamUsd = initialCumulativeUsd;
  let turnConsumedUsd = initialCumulativeUsd;
  let pendingUnscoped = 0;
  let lastSeq: number | undefined;
  let providerThreadId: string | undefined;
  let transcriptHome: string | undefined;
  let executionModel: string | undefined;

  for (let i = 0; i < rawEvents.length; i++) {
    const item = rawEvents[i];
    if (!isRec(item)) continue;
    const seq = optNum(item, "seq");
    if (pendingStartMinSeq !== undefined && seq !== undefined && seq >= pendingStartMinSeq)
      continue;
    const type = optStr(item, "type");
    if (seq !== undefined) lastSeq = lastSeq === undefined ? seq : Math.max(lastSeq, seq);

    const data = optRec(item, "data");
    if (data !== undefined) {
      providerThreadId =
        pickStr([data], ["providerThreadId", "sessionId"]) ??
        (type === "thread/identity" ? pickStr([data], ["threadId", "id"]) : undefined) ??
        providerThreadId;
      if (type === "provider.env-resolved") {
        transcriptHome = extractTranscriptHome(data) ?? transcriptHome;
      } else if (type === "client/turn/requested") {
        executionModel = pickStr([optRec(data, "execution"), data], ["model"]) ?? executionModel;
      }
    }

    const turnId = scopeTurnId(item);
    if (type === "turn/started") {
      const at = toIsoUtc(item["createdAt"]);
      if (turnId !== undefined && at !== undefined && !starts.has(turnId)) starts.set(turnId, at);
    } else if (type === "turn/usage") {
      const usageTurnId = eventTurnId(item);
      if (usageTurnId !== undefined && data !== undefined) {
        const merged = mergeNativeUsage(
          nativeUsageByTurn.get(usageTurnId),
          extractNativeTurnUsage(data, true),
        );
        if (merged !== undefined) nativeUsageByTurn.set(usageTurnId, merged);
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
        const turnDelta = roundUsd((pendingByTurn.get(turnId) ?? 0) + pendingUnscoped);
        pendingByTurn.delete(turnId);
        pendingUnscoped = 0;
        let nativeUsd: number | undefined;
        if (turnDelta > 0) {
          nativeUsd = turnDelta;
          turnConsumedUsd = roundUsd(turnConsumedUsd + turnDelta);
        }
        const nativeUsage = mergeNativeUsage(
          nativeUsageByTurn.get(turnId),
          data !== undefined ? extractNativeTurnUsage(data, false) : undefined,
        );
        nativeUsageByTurn.delete(turnId);
        turns.push({
          id: turnId,
          startedAt: starts.get(turnId) ?? endedAt,
          endedAt,
          ...(nativeUsd !== undefined ? { nativeUsd } : {}),
          ...(nativeUsage !== undefined ? { nativeUsage } : {}),
        });
      }
    }
  }

  return {
    turns,
    ...(lastSeq !== undefined ? { lastSeq } : {}),
    ...(turnConsumedUsd > 0 ? { lastCumulativeUsd: turnConsumedUsd } : {}),
    ...(trailingNativeUsdEvents.length > 0 ? { trailingNativeUsdEvents } : {}),
    ...(streamUsd > 0 ? { streamCumulativeUsd: streamUsd } : {}),
    ...(providerThreadId !== undefined ? { providerThreadId } : {}),
    ...(transcriptHome !== undefined ? { transcriptHome } : {}),
    ...(executionModel !== undefined ? { executionModel } : {}),
  };
}
