import { RunnerError, formatIsoUtc, type RunnerWork, type WorldPowers } from "telar/spec";
import { bbLogArgs, type BbShowResult } from "./bb-cli.ts";
import {
  MAX_RECENT_TURNS,
  THREAD_START,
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

/** Every reading the runner reports is its own turn's, never a running total. */
const turnEvidence = (readings: Readonly<Record<string, number>>) =>
  ({ readings, readingsScope: "turn" }) as const;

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

/**
 * The turn's stream usd, kept only when its baseline's turn recorded stream usd or none. A fixed
 * usd there (turn/usage or transcript) shows the baseline snapshot did not close that turn.
 */
function streamUsdOf(turn: BbCompletedTurn, fixedUsd: ReadonlySet<string>): number | undefined {
  const from = turn.nativeUsdFrom;
  return from === turn.id || (from !== undefined && !fixedUsd.has(from))
    ? turn.nativeUsd
    : undefined;
}

function isCompleteNativeTurn(turn: BbCompletedTurn, fixedUsd: ReadonlySet<string>): boolean {
  const r = turn.nativeUsage?.readings;
  return (
    r !== undefined &&
    (r["usd"] !== undefined || streamUsdOf(turn, fixedUsd) !== undefined) &&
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
    parsed = parseBbCompletedTurns(
      logOut.stdout,
      {
        usd: cursor.lastUsd ?? 0,
        // No snapshot has moved a zero baseline yet: it still stands at the thread's start.
        turn: cursor.lastUsdTurn ?? ((cursor.lastUsd ?? 0) === 0 ? THREAD_START : undefined),
      },
      cursor.lastSeq,
      (cursor.recentTurns ?? []).map((t) => t.id),
    );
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

  const fixedUsd = new Set<string>([
    ...(cursor.recentTurns ?? []).filter((t) => t.hasFixedUsd).map((t) => t.id),
    ...parsed.turns.filter((t) => t.nativeUsage?.readings["usd"] !== undefined).map((t) => t.id),
    ...(parsed.trailingNativeUsageEvents ?? [])
      .filter((ev) => ev.usage.readings["usd"] !== undefined)
      .map((ev) => ev.turnId),
  ]);
  const transcriptUsage = parsed.turns.some((turn) => !isCompleteNativeTurn(turn, fixedUsd))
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
  // Turns whose snapshot a charged stream delta was measured from: their usd is final.
  const streamBases = new Set<string>();
  const markBase = (from: string | undefined, turnId: string): void => {
    if (from !== undefined && from !== turnId && from !== THREAD_START) streamBases.add(from);
  };
  for (const turn of parsed.turns) {
    const streamUsd = streamUsdOf(turn, fixedUsd);
    const fromTranscript = isCompleteNativeTurn(turn, fixedUsd)
      ? undefined
      : transcriptUsage?.readingsByTurn.get(turn.id);
    const nativeReadings = turn.nativeUsage?.readings;
    const readings: Record<string, number> = {
      ...fromTranscript,
      ...(streamUsd !== undefined ? { usd: streamUsd } : {}),
      ...nativeReadings,
    };
    const recordedKeys = Object.keys(readings);
    const hasFixedUsd =
      nativeReadings?.["usd"] !== undefined ||
      (streamUsd === undefined && fromTranscript?.["usd"] !== undefined);
    if (hasFixedUsd) fixedUsd.add(turn.id);
    if (streamUsd !== undefined) markBase(turn.nativeUsdFrom, turn.id);
    const recordedUsd = !hasFixedUsd && streamUsd !== undefined ? streamUsd : undefined;
    work.push({
      id: turn.id,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      ...(recordedKeys.length > 0 ? { evidence: turnEvidence(readings) } : {}),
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
            // A later turn's stream delta already holds whatever this turn's snapshot missed.
            const closed = matched.streamClosed === true || streamBases.has(matched.id);
            const deltaUsd =
              matched.recordedUsd === undefined ? val : roundUsd(val - matched.recordedUsd);
            if (!closed && (matched.recordedUsd === undefined || deltaUsd > 0)) {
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
          evidence: turnEvidence(deltaReadings),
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
          evidence: turnEvidence(readings),
        });
      }
    }
  }

  const recordLateUsd = (turn: BbRecentTurn, costSeq: number, deltaUsd: number, from: string) => {
    if (turn.hasFixedUsd) return;
    markBase(from, turn.id);
    work.push({
      id: `${turn.id}:cost:${costSeq}`,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      evidence: turnEvidence({ usd: deltaUsd }),
    });
    const seen = new Set(turn.recordedKeys ?? []);
    seen.add("usd");
    recentById.set(turn.id, {
      ...turn,
      recordedKeys: Array.from(seen),
      recordedUsd: roundUsd((turn.recordedUsd ?? 0) + deltaUsd),
    });
  };

  for (const ev of parsed.trailingNativeUsdEvents ?? []) {
    if (ev.deltaUsd <= 0 || (ev.from !== ev.turnId && fixedUsd.has(ev.from))) continue;
    const costSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    const matched = recentById.get(ev.turnId);
    const at = fallbackAt(ev.at);
    if (matched !== undefined) {
      recordLateUsd(matched, costSeq, ev.deltaUsd, ev.from);
    } else if (!cursor.hasEvictedFixedUsd && at !== undefined) {
      markBase(ev.from, ev.turnId);
      work.push({
        id: `${ev.turnId}:cost:${costSeq}`,
        startedAt: at,
        endedAt: at,
        evidence: turnEvidence({ usd: ev.deltaUsd }),
      });
    }
  }

  const nextSeq =
    parsed.lastSeq !== undefined
      ? cursor.lastSeq !== undefined
        ? Math.max(cursor.lastSeq, parsed.lastSeq)
        : parsed.lastSeq
      : cursor.lastSeq;
  const orderedRecent = Array.from(recentById.values(), (t) =>
    streamBases.has(t.id) ? { ...t, streamClosed: true } : t,
  );
  const evictedCount = Math.max(0, orderedRecent.length - MAX_RECENT_TURNS);
  const nextHasEvictedFixedUsd =
    cursor.hasEvictedFixedUsd === true ||
    (evictedCount > 0 && orderedRecent.slice(0, evictedCount).some((t) => t.hasFixedUsd));
  const persistedRecentTurns =
    orderedRecent.length > 0 ? orderedRecent.slice(-MAX_RECENT_TURNS) : undefined;
  const nextCursor: BbPollCursor = {
    ...(shown.updatedAt !== undefined
      ? { updatedAt: String(shown.updatedAt) }
      : cursor.updatedAt !== undefined
        ? { updatedAt: cursor.updatedAt }
        : {}),
    ...(nextSeq !== undefined ? { lastSeq: nextSeq } : {}),
    ...(parsed.baseline !== undefined
      ? { lastUsd: parsed.baseline.usd, lastUsdTurn: parsed.baseline.turn }
      : cursor.lastUsd !== undefined
        ? { lastUsd: cursor.lastUsd, lastUsdTurn: cursor.lastUsdTurn }
        : {}),
    ...(persistedRecentTurns !== undefined ? { recentTurns: persistedRecentTurns } : {}),
    ...(providerThreadId !== undefined ? { providerThreadId } : {}),
    ...(providerThreadId !== undefined && providerThreadIdRank !== undefined
      ? { providerThreadIdRank }
      : {}),
    ...(transcriptHomes !== undefined ? { transcriptHomes } : {}),
    ...(nextHasEvictedFixedUsd ? { hasEvictedFixedUsd: true } : {}),
  };
  const overlay = buildOverlay(parsed, transcriptUsage?.holder?.model, existingOverlay);
  return {
    ...(work.length > 0 ? { work } : {}),
    ...(overlay !== undefined ? { overlay } : {}),
    cursor: nextCursor,
    rawLog: logOut.stdout,
  };
}
