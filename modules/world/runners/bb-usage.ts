import { RunnerError, formatIsoUtc, type RunnerWork, type WorldPowers } from "telar/spec";
import { bbLogArgs, type BbShowResult } from "./bb-cli.ts";
import {
  MAX_RECENT_TURNS,
  mergeRecentTurns,
  type BbHolderOverlay,
  type BbPollCursor,
  type BbRecentTurn,
} from "./bb-cursor.ts";
import {
  parseBbCompletedTurns,
  type BbCompletedTurn,
  type BbCompletedTurnsResult,
  type BbProviderThreadIdRank,
  type BbTranscriptHomes,
} from "./bb-log.ts";
import { bbBin, type BbOptions } from "./bb-options.ts";
import { collectSeatTranscriptUsage } from "./bb-transcript-collect.ts";

const roundUsd = (n: number): number => Number(n.toFixed(10));

const THREAD_ID_RANK: Readonly<Record<BbProviderThreadIdRank, number>> = {
  generic: 1,
  session: 2,
  provider: 3,
};

function mergeProviderThreadId(
  curId: string | undefined,
  curRank: BbProviderThreadIdRank | undefined,
  nextId: string | undefined,
  nextRank: BbProviderThreadIdRank | undefined,
): {
  readonly id?: string | undefined;
  readonly rank?: BbProviderThreadIdRank | undefined;
} {
  if (nextId === undefined) return { id: curId, rank: curRank };
  const currentScore =
    curId === undefined ? 0 : curRank !== undefined ? THREAD_ID_RANK[curRank] : 1.5;
  const nextScore = nextRank !== undefined ? THREAD_ID_RANK[nextRank] : 1;
  return nextScore >= currentScore ? { id: nextId, rank: nextRank } : { id: curId, rank: curRank };
}

function isCompleteNativeTurn(turn: BbCompletedTurn): boolean {
  const r = turn.nativeUsage?.readings;
  return (
    r !== undefined &&
    (r["usd"] !== undefined || turn.nativeUsd !== undefined) &&
    r["tokens.input"] !== undefined &&
    r["tokens.output"] !== undefined
  );
}

function buildOverlay(
  parsed: BbCompletedTurnsResult,
  transcriptModel: string | undefined,
  existing: BbHolderOverlay | undefined,
): BbHolderOverlay | undefined {
  let [model, effort, account, runtime] = [
    existing?.model,
    existing?.effort,
    existing?.account,
    existing?.runtime,
  ];
  model = transcriptModel ?? parsed.executionModel ?? model;
  const usages = [
    ...parsed.turns.map((t) => t.nativeUsage),
    ...(parsed.trailingNativeUsageEvents ?? []).map((ev) => ev.usage),
  ];
  for (const u of usages) {
    if (u === undefined) continue;
    model = u.model ?? model;
    account = u.account ?? account;
    runtime = u.runtime ?? runtime;
  }
  if (
    model === undefined &&
    effort === undefined &&
    account === undefined &&
    runtime === undefined
  ) {
    return undefined;
  }
  return {
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(runtime !== undefined ? { runtime } : {}),
  };
}

export function collectBbWork(
  shown: BbShowResult,
  options: BbOptions,
  powers: WorldPowers,
  cursor: BbPollCursor,
  existingOverlay: BbHolderOverlay | undefined,
): {
  readonly work?: readonly RunnerWork[] | undefined;
  readonly overlay?: BbHolderOverlay | undefined;
  readonly cursor?: BbPollCursor | undefined;
  readonly rawLog?: string | undefined;
} {
  const logOut = powers.process({
    executable: bbBin(options),
    args: bbLogArgs(shown.id, cursor.lastSeq),
  });
  if (logOut.exitCode !== 0 || logOut.stdout.trim().length === 0) {
    return { overlay: existingOverlay };
  }
  let parsed: BbCompletedTurnsResult;
  try {
    parsed = parseBbCompletedTurns(logOut.stdout, cursor.lastUsd ?? 0, cursor.lastSeq);
  } catch (err) {
    if (err instanceof RunnerError) return { overlay: existingOverlay };
    throw err;
  }

  const { id: providerThreadId, rank: providerThreadIdRank } = mergeProviderThreadId(
    cursor.providerThreadId,
    cursor.providerThreadIdRank,
    parsed.providerThreadId,
    parsed.providerThreadIdRank,
  );
  const transcriptHomes: BbTranscriptHomes | undefined =
    cursor.transcriptHomes !== undefined || parsed.transcriptHomes !== undefined
      ? { ...cursor.transcriptHomes, ...parsed.transcriptHomes }
      : undefined;

  const transcriptUsage = parsed.turns.some((turn) => !isCompleteNativeTurn(turn))
    ? collectSeatTranscriptUsage(
        {
          providerId: shown.providerId ?? options.provider,
          providerThreadId,
          workspacePath: shown.workspacePath,
          transcriptHome: transcriptHomes === undefined ? parsed.transcriptHome : undefined,
          transcriptHomes,
          turns: parsed.turns.map(({ id, startedAt, endedAt }) => ({ id, startedAt, endedAt })),
        },
        powers,
      )
    : undefined;

  const work: RunnerWork[] = [];
  const addedTurns: BbRecentTurn[] = [];
  for (const turn of parsed.turns) {
    const fromTranscript = isCompleteNativeTurn(turn)
      ? undefined
      : transcriptUsage?.readingsByTurn.get(turn.id);
    const nativeReadings = turn.nativeUsage?.readings;
    const readings: Record<string, number> = {
      ...fromTranscript,
      ...(turn.nativeUsd !== undefined ? { usd: turn.nativeUsd } : {}),
      ...nativeReadings,
    };
    const recordedKeys = Object.keys(readings);
    const hasFixedUsd =
      nativeReadings?.["usd"] !== undefined ||
      (turn.nativeUsd === undefined && fromTranscript?.["usd"] !== undefined);
    const recordedUsd = !hasFixedUsd && turn.nativeUsd !== undefined ? turn.nativeUsd : undefined;
    work.push({
      id: turn.id,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      ...(recordedKeys.length > 0 ? { evidence: { readings } } : {}),
    });
    addedTurns.push({
      id: turn.id,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      hasFixedUsd,
      ...(recordedKeys.length > 0 ? { recordedKeys } : {}),
      ...(recordedUsd !== undefined ? { recordedUsd } : {}),
    });
  }

  const allRecentTurns = mergeRecentTurns(cursor.recentTurns, addedTurns);
  const recentById = new Map((allRecentTurns ?? []).map((t) => [t.id, t]));
  const lastTurnId = allRecentTurns?.at(-1)?.id;
  const fallbackAt = (at?: string): string | undefined =>
    at ?? (shown.updatedAt !== undefined ? formatIsoUtc(Math.trunc(shown.updatedAt)) : undefined);

  for (const ev of parsed.trailingNativeUsageEvents ?? []) {
    const usageSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    const matched = recentById.get(ev.turnId);
    if (matched !== undefined) {
      const seen = new Set(matched.recordedKeys ?? []);
      const deltaReadings: Record<string, number> = {};
      let nextHasFixedUsd = matched.hasFixedUsd;
      let nextRecordedUsd = matched.recordedUsd;
      for (const [key, val] of Object.entries(ev.usage.readings)) {
        if (key === "usd") {
          if (!matched.hasFixedUsd) {
            const deltaUsd =
              matched.recordedUsd === undefined ? val : roundUsd(val - matched.recordedUsd);
            if (matched.recordedUsd === undefined || deltaUsd > 0) {
              deltaReadings["usd"] = deltaUsd;
              nextRecordedUsd = roundUsd((matched.recordedUsd ?? 0) + deltaUsd);
            }
            nextHasFixedUsd = true;
            seen.add("usd");
          }
        } else if (!seen.has(key)) {
          deltaReadings[key] = val;
          seen.add(key);
        }
      }
      recentById.set(matched.id, {
        ...matched,
        hasFixedUsd: nextHasFixedUsd,
        ...(seen.size > 0 ? { recordedKeys: Array.from(seen) } : {}),
        ...(nextRecordedUsd !== undefined ? { recordedUsd: nextRecordedUsd } : {}),
      });
      if (Object.keys(deltaReadings).length > 0) {
        work.push({
          id: `${matched.id}:cost:usage:${usageSeq}`,
          startedAt: matched.startedAt,
          endedAt: matched.endedAt,
          evidence: { readings: deltaReadings },
        });
      }
    } else {
      const readings: Record<string, number> = {};
      for (const [key, val] of Object.entries(ev.usage.readings)) {
        if (key === "usd" && cursor.hasEvictedFixedUsd) continue;
        readings[key] = val;
      }
      const at = fallbackAt(ev.at);
      if (at !== undefined && Object.keys(readings).length > 0) {
        work.push({
          id: `${ev.turnId}:cost:usage:${usageSeq}`,
          startedAt: at,
          endedAt: at,
          evidence: { readings },
        });
      }
    }
  }

  const recordLateUsd = (turn: BbRecentTurn, costSeq: number, deltaUsd: number): void => {
    if (turn.hasFixedUsd) return;
    work.push({
      id: `${turn.id}:cost:${costSeq}`,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      evidence: { readings: { usd: deltaUsd } },
    });
    const seen = new Set(turn.recordedKeys ?? []);
    seen.add("usd");
    recentById.set(turn.id, {
      ...turn,
      recordedKeys: Array.from(seen),
      recordedUsd: roundUsd((turn.recordedUsd ?? 0) + deltaUsd),
    });
  };

  let hasUnconsumedTrailing = false;
  for (const ev of parsed.trailingNativeUsdEvents ?? []) {
    if (ev.deltaUsd <= 0) continue;
    const costSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    if (ev.turnId !== undefined) {
      const matched = recentById.get(ev.turnId);
      if (matched !== undefined) {
        recordLateUsd(matched, costSeq, ev.deltaUsd);
      } else if (!cursor.hasEvictedFixedUsd) {
        const at = fallbackAt(ev.at);
        if (at !== undefined) {
          work.push({
            id: `${ev.turnId}:cost:${costSeq}`,
            startedAt: at,
            endedAt: at,
            evidence: { readings: { usd: ev.deltaUsd } },
          });
        } else {
          hasUnconsumedTrailing = true;
        }
      }
    } else if (lastTurnId !== undefined) {
      const lastTurn = recentById.get(lastTurnId);
      if (lastTurn !== undefined) recordLateUsd(lastTurn, costSeq, ev.deltaUsd);
    } else {
      hasUnconsumedTrailing = true;
    }
  }

  const nextSeq =
    parsed.lastSeq !== undefined
      ? cursor.lastSeq !== undefined
        ? Math.max(cursor.lastSeq, parsed.lastSeq)
        : parsed.lastSeq
      : cursor.lastSeq;
  const candidateUsd = !hasUnconsumedTrailing
    ? (parsed.streamCumulativeUsd ?? parsed.lastCumulativeUsd)
    : parsed.lastCumulativeUsd;
  const nextUsd =
    candidateUsd !== undefined
      ? cursor.lastUsd !== undefined
        ? Math.max(cursor.lastUsd, candidateUsd)
        : candidateUsd
      : cursor.lastUsd;
  const orderedRecent = Array.from(recentById.values());
  const evictedCount = Math.max(0, orderedRecent.length - MAX_RECENT_TURNS);
  const nextHasEvictedFixedUsd =
    cursor.hasEvictedFixedUsd === true ||
    (evictedCount > 0 && orderedRecent.slice(0, evictedCount).some((t) => t.hasFixedUsd));
  const persistedRecentTurns =
    orderedRecent.length > 0 ? orderedRecent.slice(-MAX_RECENT_TURNS) : undefined;
  let addedUsd = 0;
  let addedCacheRead = 0;
  for (const item of work) {
    const r = item.evidence?.readings;
    if (r === undefined) continue;
    const usd = r["usd"];
    if (typeof usd === "number" && Number.isFinite(usd) && usd > 0) {
      addedUsd = roundUsd(addedUsd + usd);
    }
    const cacheRead = r["tokens.cacheRead"];
    if (typeof cacheRead === "number" && Number.isFinite(cacheRead) && cacheRead > 0) {
      addedCacheRead += cacheRead;
    }
  }
  const nextThreadTurns =
    parsed.turns.length > 0 ? (cursor.threadTurns ?? 0) + parsed.turns.length : cursor.threadTurns;
  const nextThreadUsd =
    addedUsd > 0 ? roundUsd((cursor.threadUsd ?? 0) + addedUsd) : cursor.threadUsd;
  const nextThreadCacheRead =
    addedCacheRead > 0 ? (cursor.threadCacheRead ?? 0) + addedCacheRead : cursor.threadCacheRead;
  const nextCursor: BbPollCursor = {
    ...(shown.updatedAt !== undefined
      ? { updatedAt: String(shown.updatedAt) }
      : cursor.updatedAt !== undefined
        ? { updatedAt: cursor.updatedAt }
        : {}),
    ...(nextSeq !== undefined ? { lastSeq: nextSeq } : {}),
    ...(nextUsd !== undefined ? { lastUsd: nextUsd } : {}),
    ...(persistedRecentTurns !== undefined ? { recentTurns: persistedRecentTurns } : {}),
    ...(providerThreadId !== undefined ? { providerThreadId } : {}),
    ...(providerThreadId !== undefined && providerThreadIdRank !== undefined
      ? { providerThreadIdRank }
      : {}),
    ...(transcriptHomes !== undefined ? { transcriptHomes } : {}),
    ...(nextHasEvictedFixedUsd ? { hasEvictedFixedUsd: true } : {}),
    ...(nextThreadTurns !== undefined ? { threadTurns: nextThreadTurns } : {}),
    ...(nextThreadUsd !== undefined ? { threadUsd: nextThreadUsd } : {}),
    ...(nextThreadCacheRead !== undefined ? { threadCacheRead: nextThreadCacheRead } : {}),
  };
  const overlay = buildOverlay(parsed, transcriptUsage?.holder?.model, existingOverlay);
  return {
    ...(work.length > 0 ? { work } : {}),
    ...(overlay !== undefined ? { overlay } : {}),
    cursor: nextCursor,
    rawLog: logOut.stdout,
  };
}
