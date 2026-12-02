import { RunnerError, formatIsoUtc, type RunnerWork, type WorldPowers } from "telar/spec";
import { bbLogArgs, type BbShowResult } from "./bb-cli.ts";
import {
  MAX_RECENT_TURNS,
  mergeRecentTurns,
  parseUsageReply,
  type BbHolderOverlay,
  type BbPollCursor,
  type BbRecentTurn,
} from "./bb-cursor.ts";
import { parseBbCompletedTurns, type BbCompletedTurnsResult } from "./bb-log.ts";
import { bbBin, type BbOptions } from "./bb-options.ts";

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

  let usage: ReturnType<typeof parseUsageReply>;
  if (options.usageCommand !== undefined && parsed.turns.length > 0) {
    const [executable, ...args] = options.usageCommand;
    const usageOut = powers.process({
      executable,
      args,
      stdin: JSON.stringify({
        thread: shown.id,
        turns: parsed.turns.map(({ id, startedAt, endedAt }) => ({ id, startedAt, endedAt })),
      }),
    });
    if (usageOut.exitCode === 0 && usageOut.stdout.trim().length > 0) {
      usage = parseUsageReply(usageOut.stdout);
    }
  }

  const work: RunnerWork[] = parsed.turns.map((turn) => {
    const fromCmd = usage?.readingsByTurn.get(turn.id);
    const readings: Record<string, number> = {
      ...(turn.nativeUsd !== undefined ? { usd: turn.nativeUsd } : {}),
      ...fromCmd,
    };
    return {
      id: turn.id,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      ...(Object.keys(readings).length > 0 ? { evidence: { readings } } : {}),
    };
  });

  const addedTurns: BbRecentTurn[] = parsed.turns.map((turn) => ({
    id: turn.id,
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    hasAdapterUsd: usage?.readingsByTurn.get(turn.id)?.["usd"] !== undefined,
  }));
  const allRecentTurns = mergeRecentTurns(cursor.recentTurns, addedTurns);
  const recentById = new Map((allRecentTurns ?? []).map((t) => [t.id, t]));
  const lastTurn = allRecentTurns?.at(-1);

  let hasUnconsumedTrailing = false;
  for (const ev of parsed.trailingNativeUsdEvents ?? []) {
    if (ev.deltaUsd <= 0) continue;
    const costSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    if (ev.turnId !== undefined) {
      const matched = recentById.get(ev.turnId);
      if (matched !== undefined) {
        if (!matched.hasAdapterUsd) {
          work.push({
            id: `${matched.id}:cost:${costSeq}`,
            startedAt: matched.startedAt,
            endedAt: matched.endedAt,
            evidence: { readings: { usd: ev.deltaUsd } },
          });
        }
      } else if (options.usageCommand === undefined) {
        const at =
          ev.at ??
          (shown.updatedAt !== undefined ? formatIsoUtc(Math.trunc(shown.updatedAt)) : undefined);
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
    } else if (lastTurn !== undefined) {
      if (!lastTurn.hasAdapterUsd) {
        work.push({
          id: `${lastTurn.id}:cost:${costSeq}`,
          startedAt: lastTurn.startedAt,
          endedAt: lastTurn.endedAt,
          evidence: { readings: { usd: ev.deltaUsd } },
        });
      }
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
  const persistedRecentTurns = allRecentTurns?.slice(-MAX_RECENT_TURNS);
  const nextCursor: BbPollCursor = {
    ...(shown.updatedAt !== undefined
      ? { updatedAt: String(shown.updatedAt) }
      : cursor.updatedAt !== undefined
        ? { updatedAt: cursor.updatedAt }
        : {}),
    ...(nextSeq !== undefined ? { lastSeq: nextSeq } : {}),
    ...(nextUsd !== undefined ? { lastUsd: nextUsd } : {}),
    ...(persistedRecentTurns !== undefined ? { recentTurns: persistedRecentTurns } : {}),
  };
  const overlay: BbHolderOverlay | undefined =
    usage?.holder !== undefined ? { ...existingOverlay, ...usage.holder } : existingOverlay;
  return {
    ...(work.length > 0 ? { work } : {}),
    ...(overlay !== undefined ? { overlay } : {}),
    cursor: nextCursor,
  };
}
