import { RunnerError, formatIsoUtc, parseIsoUtc } from "telar/spec";
import { isRec, optNum, optStr, type Rec } from "./bb-cli.ts";

export interface BbCompletedTurn {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly nativeUsd?: number | undefined;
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
  const turns: BbCompletedTurn[] = [];
  const trailingNativeUsdEvents: BbTrailingNativeUsd[] = [];
  const seenCompleted = new Set<string>();
  let streamUsd = initialCumulativeUsd;
  let turnConsumedUsd = initialCumulativeUsd;
  let pendingUnscoped = 0;
  let lastSeq: number | undefined;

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
        turns.push({
          id: turnId,
          startedAt: starts.get(turnId) ?? endedAt,
          endedAt,
          ...(nativeUsd !== undefined ? { nativeUsd } : {}),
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
  };
}
