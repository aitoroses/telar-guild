import { RunnerError, formatIsoUtc, parseIsoUtc } from "telar/spec";
import { isRec, optNum, optStr, type Rec } from "./bb-cli.ts";

const MAX_RECENT_TURNS = 32;
const THREAD_START = "thread-start";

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
  /** The turn whose snapshot `nativeUsd` was measured from: this turn, its predecessor, or `THREAD_START`. */
  readonly nativeUsdFrom?: string | undefined;
  /** A provider session restarted in this turn: the new session's first snapshot, charged to no turn. */
  readonly restartUsd?: number | undefined;
  readonly nativeUsage?: BbNativeTurnUsage | undefined;
}

export interface BbTrailingNativeUsd {
  readonly seq?: number | undefined;
  readonly deltaUsd: number;
  readonly at?: string | undefined;
  readonly turnId: string;
  /** The turn whose snapshot the delta was measured from. */
  readonly from: string;
}

export interface BbTrailingNativeUsage {
  readonly turnId: string;
  readonly usage: BbNativeTurnUsage;
  readonly seq?: number | undefined;
  readonly at?: string | undefined;
}

export type BbTranscriptHomes = Readonly<
  Partial<Record<"claude" | "codex" | "antigravity", string>>
>;

export type BbProviderThreadIdRank = "provider" | "session" | "generic";

/** The stream usd snapshot the next delta is measured from, and the turn that snapshot closed. */
export interface BbUsdBaseline {
  readonly usd: number;
  /** A turn id, `THREAD_START`, or undefined when the runner cannot know it. */
  readonly turn?: string | undefined;
}

export interface BbCompletedTurnsResult {
  readonly turns: readonly BbCompletedTurn[];
  readonly lastSeq?: number | undefined;
  /** Present once a snapshot moved the baseline. */
  readonly baseline?: BbUsdBaseline | undefined;
  readonly trailingNativeUsdEvents?: readonly BbTrailingNativeUsd[] | undefined;
  readonly trailingNativeUsageEvents?: readonly BbTrailingNativeUsage[] | undefined;
  readonly providerThreadId?: string | undefined;
  readonly providerThreadIdRank?: BbProviderThreadIdRank | undefined;
  readonly transcriptHome?: string | undefined;
  readonly transcriptHomes?: BbTranscriptHomes | undefined;
  readonly executionModel?: string | undefined;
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
  const cost = usage["cost"];
  if (!isRec(cost) || cost["currency"] !== "USD") return undefined;
  const amount = optNum(cost, "amount");
  return amount !== undefined && amount >= 0 ? amount : undefined;
}

const roundUsd = (n: number): number => Number(n.toFixed(10));
const words = (s: string): readonly string[] => s.split(" ");
const HOME_ENV_FAMILY: Readonly<Record<string, "claude" | "codex" | "antigravity">> = {
  CLAUDE_CONFIG_DIR: "claude",
  CODEX_HOME: "codex",
  ANTIGRAVITY_HOME: "antigravity",
};
const USAGE_KEYS = words("usage turnUsage metrics readings");
const IDENTITY_FALLBACK_KEYS = words("threadId id");
const K = {
  in: words("tokens.input inputTokens input_tokens promptTokens prompt_tokens input prompt"),
  out: words(
    "tokens.output outputTokens output_tokens completionTokens completion_tokens output completion",
  ),
  cRead: words(
    "tokens.cacheRead tokens.cache_read cacheReadTokens cache_read_tokens cacheReadInputTokens cache_read_input_tokens cachedInputTokens cached_input_tokens cacheRead cache_read cached",
  ),
  cWrite: words(
    "tokens.cacheWrite tokens.cache_write cacheWriteTokens cache_write_tokens cacheCreationInputTokens cache_creation_input_tokens cacheCreationTokens cache_creation_tokens cacheWrite cache_write",
  ),
  w5: words("cacheWrite5m cache_write_5m ephemeral_5m_input_tokens ephemeral5mInputTokens"),
  w1: words("cacheWrite1h cache_write_1h ephemeral_1h_input_tokens ephemeral1hInputTokens"),
  usd: words("usd costUsd cost_usd totalCostUsd total_cost_usd"),
  costAmt: words("amount usd total totalUsd total_usd"),
} as const;
const optRec = (o: Rec | undefined, k: string): Rec | undefined =>
  o !== undefined && isRec(o[k]) ? o[k] : undefined;
const isNonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const isNonNegNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;
const pickStr = (s: readonly (Rec | undefined)[], keys: readonly string[]): string | undefined => {
  for (const src of s)
    if (src !== undefined) for (const k of keys) if (isNonEmptyStr(src[k])) return src[k];
  return undefined;
};
const pickNum = (s: readonly (Rec | undefined)[], keys: readonly string[]): number | undefined => {
  for (const src of s)
    if (src !== undefined) for (const k of keys) if (isNonNegNum(src[k])) return src[k];
  return undefined;
};

function collectTranscriptHomes(data: Rec, target: Record<string, string>): void {
  for (const e of Array.isArray(data["entries"]) ? data["entries"] : []) {
    if (!isRec(e)) continue;
    const f = HOME_ENV_FAMILY[pickStr([e], ["name", "key"]) ?? ""];
    const v = f !== undefined ? pickStr([e], ["value"]) : undefined;
    if (f !== undefined && v !== undefined) target[f] = v;
  }
  for (const map of [...words("env resolved environment").map((k) => optRec(data, k)), data]) {
    if (map === undefined) continue;
    for (const [k, f] of Object.entries(HOME_ENV_FAMILY))
      if (isNonEmptyStr(map[k])) target[f] = map[k];
  }
}

function extractUsd(src: Rec | undefined): number | undefined {
  if (src === undefined) return undefined;
  const direct = pickNum([src], K.usd);
  if (direct !== undefined) return roundUsd(direct);
  const cost = optRec(src, "cost");
  const cur = cost !== undefined ? pickStr([cost], ["currency"]) : undefined;
  if (cost === undefined || (cur !== undefined && cur.toUpperCase() !== "USD")) return undefined;
  const amt = pickNum([cost], K.costAmt);
  return amt !== undefined ? roundUsd(amt) : undefined;
}

function extractReadings(src: Rec): Record<string, number> {
  const rObj = optRec(src, "readings");
  const tObj = optRec(src, "tokens");
  const ccObj = optRec(src, "cacheCreation") ?? optRec(src, "cache_creation");
  const srcs = [rObj, tObj, src];
  const [w5, w1] = [pickNum([tObj, ccObj, src], K.w5), pickNum([tObj, ccObj, src], K.w1)];
  const cw =
    pickNum(srcs, K.cWrite) ??
    (w5 !== undefined || w1 !== undefined ? (w5 ?? 0) + (w1 ?? 0) : undefined);
  const out: Record<string, number> = {};
  for (const [k, v] of [
    ["tokens.input", pickNum(srcs, K.in)],
    ["tokens.output", pickNum(srcs, K.out)],
    ["tokens.cacheRead", pickNum(srcs, K.cRead)],
    ["tokens.cacheWrite", cw],
    ["usd", extractUsd(rObj) ?? extractUsd(src)],
  ] as const)
    if (v !== undefined) out[k] = v;
  return out;
}

function extractNativeTurnUsage(data: Rec, allowDataRoot: boolean): BbNativeTurnUsage | undefined {
  const containers = USAGE_KEYS.map((k) => optRec(data, k)).filter(
    (c): c is Rec => c !== undefined,
  );
  if (allowDataRoot || isRec(data["tokens"]) || isRec(data["cost"])) containers.push(data);
  if (containers.length === 0) return undefined;
  const readings: Record<string, number> = {};
  for (const c of containers)
    for (const [k, v] of Object.entries(extractReadings(c))) readings[k] ??= v;
  const topUsd = readings["usd"] === undefined ? extractUsd(data) : undefined;
  if (topUsd !== undefined) readings["usd"] = topUsd;
  if (Object.keys(readings).length === 0) return undefined;
  const meta: readonly Rec[] = [...containers, data];
  const model = pickStr([...meta, optRec(data, "execution")], ["model", "modelId", "model_id"]);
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

const mergeUsage = (
  prev: BbNativeTurnUsage | undefined,
  next: BbNativeTurnUsage,
): BbNativeTurnUsage =>
  prev === undefined
    ? next
    : { ...prev, ...next, readings: { ...prev.readings, ...next.readings } };

/**
 * Pairs completed turns and their usage. A stream usd snapshot charges `usd - baseline.usd` to its
 * turn T only when the baseline closed T or T's predecessor, so a delta never spans turns.
 * `priorTurnIds` are the thread's earlier completed turns, oldest first.
 */
export function parseBbCompletedTurns(
  stdout: string,
  initialBaseline: BbUsdBaseline = { usd: 0, turn: THREAD_START },
  afterSeq?: number,
  priorTurnIds: readonly string[] = [],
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
  for (let i = 0; i < rawEvents.length; i++) {
    const item = rawEvents[i];
    if (!isRec(item) || optStr(item, "type") !== "turn/completed") continue;
    const seq = optNum(item, "seq");
    if (pendingStartMinSeq !== undefined && seq !== undefined && seq >= pendingStartMinSeq)
      continue;
    if (afterSeq !== undefined && seq !== undefined && seq <= afterSeq) continue;
    const turnId = scopeTurnId(item);
    const endedAt = toIsoUtc(item["createdAt"]);
    if (turnId !== undefined && endedAt !== undefined) batchCompletedIds.add(turnId);
  }
  const turnOrder = [
    ...priorTurnIds.filter((id) => !batchCompletedIds.has(id)),
    ...batchCompletedIds,
  ];
  const predecessorOf = (turn: string): string | undefined => {
    const k = turnOrder.indexOf(turn);
    if (k > 0) return turnOrder[k - 1];
    return k === 0 && priorTurnIds.length < MAX_RECENT_TURNS ? THREAD_START : undefined;
  };
  let lastSeenTurn = priorTurnIds.at(-1);
  let turnInProgress: string | undefined;

  const [starts, pendingByTurn, pendingFrom, restartByTurn, turnIndexById] = [
    new Map<string, string>(),
    new Map<string, number>(),
    new Map<string, string>(),
    new Map<string, number>(),
    new Map<string, number>(),
  ];
  const [nativeUsageByTurn, trailingUsageByTurn] = [
    new Map<string, BbNativeTurnUsage>(),
    new Map<string, BbTrailingNativeUsage>(),
  ];
  const [turns, trailingNativeUsdEvents]: [BbCompletedTurn[], BbTrailingNativeUsd[]] = [[], []];
  const seenCompleted = new Set<string>();
  const transcriptHomes: Record<string, string> = {};
  let baseline = initialBaseline;
  let lastSeq: number | undefined;
  let [explicitThreadId, sessionThreadId, fallbackThreadId, executionModel]: (
    | string
    | undefined
  )[] = [];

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
      explicitThreadId = pickStr([data], ["providerThreadId"]) ?? explicitThreadId;
      sessionThreadId = pickStr([data], ["sessionId"]) ?? sessionThreadId;
      if (type === "thread/identity") {
        fallbackThreadId = pickStr([data], IDENTITY_FALLBACK_KEYS) ?? fallbackThreadId;
      } else if (type === "provider.env-resolved") collectTranscriptHomes(data, transcriptHomes);
      else if (type === "client/turn/requested") {
        executionModel = pickStr([optRec(data, "execution"), data], ["model"]) ?? executionModel;
      }
    }
    const turnId = scopeTurnId(item);
    if (type === "turn/started") {
      const at = toIsoUtc(item["createdAt"]);
      if (turnId !== undefined && at !== undefined && !starts.has(turnId)) starts.set(turnId, at);
      if (turnId !== undefined && batchCompletedIds.has(turnId) && !seenCompleted.has(turnId))
        turnInProgress = turnId;
    } else if (type === "turn/usage" && data !== undefined) {
      const tid = turnId ?? optStr(data, "turnId");
      const extracted = tid !== undefined ? extractNativeTurnUsage(data, true) : undefined;
      if (tid === undefined || extracted === undefined) continue;
      const idx = turnIndexById.get(tid);
      const existing = idx !== undefined ? turns[idx] : undefined;
      if (idx !== undefined && existing !== undefined) {
        turns[idx] = { ...existing, nativeUsage: mergeUsage(existing.nativeUsage, extracted) };
      } else if (batchCompletedIds.has(tid)) {
        nativeUsageByTurn.set(tid, mergeUsage(nativeUsageByTurn.get(tid), extracted));
      } else if (afterSeq === undefined || seq === undefined || seq > afterSeq) {
        const prev = trailingUsageByTurn.get(tid);
        const [at, latestSeq] = [toIsoUtc(item["createdAt"]) ?? prev?.at, seq ?? prev?.seq];
        trailingUsageByTurn.set(tid, {
          turnId: tid,
          usage: mergeUsage(prev?.usage, extracted),
          ...(latestSeq !== undefined ? { seq: latestSeq } : {}),
          ...(at !== undefined ? { at } : {}),
        });
      }
    } else if (type === "thread/contextWindowUsage/updated") {
      const usd = contextWindowUsd(item);
      if (usd === undefined) continue;
      // An unscoped snapshot belongs to the turn started and not yet completed, else to the
      // latest completed one, so the same log gives the same turn however polls group it.
      const turn = turnId ?? turnInProgress ?? lastSeenTurn;
      const from = baseline.turn;
      const charges =
        usd > baseline.usd &&
        turn !== undefined &&
        from !== undefined &&
        (from === turn || from === predecessorOf(turn));
      const deltaUsd = roundUsd(usd - baseline.usd);
      if (usd < baseline.usd && turn !== undefined && !seenCompleted.has(turn))
        restartByTurn.set(turn, usd);
      baseline = { usd, turn };
      if (!charges || turn === undefined || from === undefined) continue;
      if (batchCompletedIds.has(turn) && !seenCompleted.has(turn)) {
        pendingByTurn.set(turn, roundUsd((pendingByTurn.get(turn) ?? 0) + deltaUsd));
        if (!pendingFrom.has(turn)) pendingFrom.set(turn, from);
      } else {
        const at = toIsoUtc(item["createdAt"]);
        trailingNativeUsdEvents.push({
          deltaUsd,
          turnId: turn,
          from,
          ...(seq !== undefined ? { seq } : {}),
          ...(at !== undefined ? { at } : {}),
        });
      }
    } else if (type === "turn/completed") {
      if (afterSeq !== undefined && seq !== undefined && seq <= afterSeq) continue;
      const endedAt = toIsoUtc(item["createdAt"]);
      if (turnId !== undefined && endedAt !== undefined && !seenCompleted.has(turnId)) {
        seenCompleted.add(turnId);
        lastSeenTurn = turnId;
        if (turnInProgress === turnId) turnInProgress = undefined;
        const turnDelta = pendingByTurn.get(turnId) ?? 0;
        const nativeUsdFrom = pendingFrom.get(turnId);
        const restartUsd = restartByTurn.get(turnId);
        pendingByTurn.delete(turnId);
        const nativeUsd = turnDelta > 0 ? turnDelta : undefined;
        const completedUsage = data !== undefined ? extractNativeTurnUsage(data, false) : undefined;
        const prevUsage = nativeUsageByTurn.get(turnId);
        const nativeUsage =
          completedUsage !== undefined ? mergeUsage(prevUsage, completedUsage) : prevUsage;
        nativeUsageByTurn.delete(turnId);
        turnIndexById.set(turnId, turns.length);
        turns.push({
          id: turnId,
          startedAt: starts.get(turnId) ?? endedAt,
          endedAt,
          ...(nativeUsd !== undefined ? { nativeUsd, nativeUsdFrom } : {}),
          ...(restartUsd !== undefined ? { restartUsd } : {}),
          ...(nativeUsage !== undefined ? { nativeUsage } : {}),
        });
      }
    }
  }

  const threadIdentity: readonly [string, BbProviderThreadIdRank] | undefined =
    explicitThreadId !== undefined
      ? [explicitThreadId, "provider"]
      : sessionThreadId !== undefined
        ? [sessionThreadId, "session"]
        : fallbackThreadId !== undefined
          ? [fallbackThreadId, "generic"]
          : undefined;
  const trailingNativeUsageEvents = Array.from(trailingUsageByTurn.values());
  const homeEntries = Object.entries(transcriptHomes);
  const transcriptHome = homeEntries.length === 1 ? homeEntries[0]?.[1] : undefined;
  return {
    turns,
    ...(lastSeq !== undefined ? { lastSeq } : {}),
    ...(baseline !== initialBaseline ? { baseline } : {}),
    ...(trailingNativeUsdEvents.length > 0 ? { trailingNativeUsdEvents } : {}),
    ...(trailingNativeUsageEvents.length > 0 ? { trailingNativeUsageEvents } : {}),
    ...(threadIdentity !== undefined
      ? { providerThreadId: threadIdentity[0], providerThreadIdRank: threadIdentity[1] }
      : {}),
    ...(transcriptHome !== undefined ? { transcriptHome } : {}),
    ...(homeEntries.length > 0 ? { transcriptHomes } : {}),
    ...(executionModel !== undefined ? { executionModel } : {}),
  };
}
