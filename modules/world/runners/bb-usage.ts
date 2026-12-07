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
  type BbNativeTurnUsage,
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
 * Stream usd per turn, and the proof a baseline closed its turn. A turn is closed when the usd its
 * own snapshots cover (its stream delta, plus a restarted session's first snapshot) covers the usd
 * its turn/usage reported, so a delta measured from its snapshot holds no part of it. A later
 * turn's stream delta counts only from the thread's start, from within itself, or from a closed
 * predecessor.
 */
class StreamLedger {
  readonly #stream = new Map<string, number>();
  readonly #covered = new Map<string, number>();
  readonly #usage = new Map<string, number>();

  constructor(recent: readonly BbRecentTurn[], parsed: BbCompletedTurnsResult) {
    for (const t of recent) {
      if (t.snapshotUsd !== undefined) this.#covered.set(t.id, t.snapshotUsd);
      if (t.usageUsd !== undefined) this.#usage.set(t.id, t.usageUsd);
    }
    for (const ev of parsed.trailingNativeUsageEvents ?? []) this.#noteUsage(ev.turnId, ev.usage);
    for (const turn of parsed.turns) {
      this.#noteUsage(turn.id, turn.nativeUsage);
      if (turn.restartUsd !== undefined) this.#cover(turn.id, turn.restartUsd);
      if (turn.nativeUsd !== undefined && this.counts(turn.nativeUsdFrom, turn.id))
        this.addStream(turn.id, turn.nativeUsd);
    }
  }

  #cover(turnId: string, usd: number): void {
    this.#covered.set(turnId, roundUsd((this.#covered.get(turnId) ?? 0) + usd));
  }

  #noteUsage(turnId: string, usage: BbNativeTurnUsage | undefined): void {
    const usd = usage?.readings["usd"];
    if (usd !== undefined) this.#usage.set(turnId, usd);
  }

  /** Whether a stream delta measured from `from`'s snapshot belongs to `turnId` alone. */
  counts(from: string | undefined, turnId: string): boolean {
    if (from === THREAD_START || from === turnId) return true;
    if (from === undefined) return false;
    const [covered, usage] = [this.#covered.get(from), this.#usage.get(from)];
    return covered !== undefined && usage !== undefined && covered >= usage - 1e-9;
  }

  streamUsd(turnId: string): number | undefined {
    return this.#stream.get(turnId);
  }

  addStream(turnId: string, usd: number): void {
    this.#stream.set(turnId, roundUsd((this.#stream.get(turnId) ?? 0) + usd));
    this.#cover(turnId, usd);
  }

  persist(turn: BbRecentTurn): BbRecentTurn {
    const [snapshotUsd, usageUsd] = [this.#covered.get(turn.id), this.#usage.get(turn.id)];
    return {
      ...turn,
      ...(snapshotUsd !== undefined ? { snapshotUsd } : {}),
      ...(usageUsd !== undefined ? { usageUsd } : {}),
    };
  }
}

function isCompleteNativeTurn(turn: BbCompletedTurn, ledger: StreamLedger): boolean {
  const r = turn.nativeUsage?.readings;
  return (
    r !== undefined &&
    (r["usd"] !== undefined || ledger.streamUsd(turn.id) !== undefined) &&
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

  const ledger = new StreamLedger(cursor.recentTurns ?? [], parsed);
  const transcriptUsage = parsed.turns.some((turn) => !isCompleteNativeTurn(turn, ledger))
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
    const streamUsd = ledger.streamUsd(turn.id);
    const fromTranscript = isCompleteNativeTurn(turn, ledger)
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

  const recordLateUsd = (turn: BbRecentTurn, costSeq: number, deltaUsd: number): void => {
    if (turn.hasFixedUsd) return;
    ledger.addStream(turn.id, deltaUsd);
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
    if (ev.deltaUsd <= 0 || !ledger.counts(ev.from, ev.turnId)) continue;
    const costSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    const matched = recentById.get(ev.turnId);
    const at = fallbackAt(ev.at);
    if (matched !== undefined) {
      recordLateUsd(matched, costSeq, ev.deltaUsd);
    } else if (!cursor.hasEvictedFixedUsd && at !== undefined) {
      ledger.addStream(ev.turnId, ev.deltaUsd);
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
  const orderedRecent = Array.from(recentById.values(), (t) => ledger.persist(t));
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
