import { RunnerError, formatIsoUtc, type RunnerWork, type WorldPowers } from "telar/spec";
import { bbLogArgs, type BbShowResult } from "./bb-cli.ts";
import {
  MAX_RECENT_TURNS,
  mergeHolderOverlay,
  mergeRecentTurns,
  type BbPollCursor,
  type BbRecentTurn,
} from "./bb-cursor.ts";
import { BB_DEFAULT_BIN, type BbHolderOverlay, type BbOptions } from "./bb-options.ts";
import {
  USAGE_READING_KEYS,
  hasCompleteNativeReadings,
  parseBbCompletedTurns,
  type BbCompletedTurnsResult,
  type BbUsageReadings,
  type UsageReadingKey,
} from "./bb-turns.ts";
import { roundUsd } from "./usage-pricing.ts";

export interface UsageTurnWindow {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
}

export interface UsageCommandInput {
  readonly thread: string;
  readonly providerId?: string | undefined;
  readonly providerThreadId?: string | undefined;
  readonly turns: readonly UsageTurnWindow[];
  readonly contextTurns?: readonly UsageTurnWindow[] | undefined;
}

export interface UsageCommandTurnOutput {
  readonly id: string;
  readonly readings: BbUsageReadings;
}

export interface UsageCommandOutput {
  readonly holder?: BbHolderOverlay | undefined;
  readonly turns?: readonly UsageCommandTurnOutput[] | undefined;
}

const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const nonEmptyStr = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim().length > 0 ? v : undefined;

export function parseUsageReply(stdout: string):
  | {
      readonly holder?: BbHolderOverlay | undefined;
      readonly readingsByTurn: ReadonlyMap<string, BbUsageReadings>;
    }
  | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!isRec(parsed)) return undefined;

  let holder: BbHolderOverlay | undefined;
  if (isRec(parsed["holder"])) {
    const h = parsed["holder"];
    const model = nonEmptyStr(h["model"]);
    const account = nonEmptyStr(h["account"]);
    const runtime = nonEmptyStr(h["runtime"]);
    if (model !== undefined || account !== undefined || runtime !== undefined) {
      holder = {
        ...(model !== undefined ? { model } : {}),
        ...(account !== undefined ? { account } : {}),
        ...(runtime !== undefined ? { runtime } : {}),
      };
    }
  }

  const readingsByTurn = new Map<string, BbUsageReadings>();
  if (Array.isArray(parsed["turns"])) {
    for (const item of parsed["turns"]) {
      if (!isRec(item)) continue;
      const id = nonEmptyStr(item["id"]);
      const raw = item["readings"];
      if (id === undefined || !isRec(raw)) continue;
      const clean: Partial<Record<UsageReadingKey, number>> = {};
      for (const key of USAGE_READING_KEYS) {
        const val = raw[key];
        if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
          clean[key] = val;
        }
      }
      if (Object.keys(clean).length > 0) readingsByTurn.set(id, clean);
    }
  }

  return { ...(holder !== undefined ? { holder } : {}), readingsByTurn };
}

function reconcileLateReadings(
  recorded: BbUsageReadings | undefined,
  incoming: BbUsageReadings,
): { readonly delta: BbUsageReadings; readonly nextRecorded: BbUsageReadings } {
  const delta: Partial<Record<UsageReadingKey, number>> = {};
  const nextRecorded: Partial<Record<UsageReadingKey, number>> = { ...recorded };
  for (const key of USAGE_READING_KEYS) {
    const incomingVal = incoming[key];
    if (incomingVal === undefined) continue;
    const prevVal = recorded?.[key];
    if (prevVal === undefined) {
      delta[key] = incomingVal;
      nextRecorded[key] = incomingVal;
    } else if (incomingVal > prevVal) {
      const diff = key === "usd" ? roundUsd(incomingVal - prevVal) : incomingVal - prevVal;
      if (diff > 0) {
        delta[key] = diff;
        nextRecorded[key] = incomingVal;
      }
    }
  }
  return { delta, nextRecorded };
}

function addRecordedUsd(recorded: BbUsageReadings | undefined, deltaUsd: number): BbUsageReadings {
  return {
    ...recorded,
    usd: roundUsd((recorded?.usd ?? 0) + deltaUsd),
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
} {
  const logOut = powers.process({
    executable: options.bin ?? BB_DEFAULT_BIN,
    args: bbLogArgs(shown.id, cursor.lastSeq),
  });
  const baseOverlay = mergeHolderOverlay(
    existingOverlay,
    shown.model !== undefined ? { model: shown.model } : undefined,
  );
  if (logOut.exitCode !== 0 || logOut.stdout.trim().length === 0) {
    return baseOverlay !== undefined ? { overlay: baseOverlay } : {};
  }
  let parsed: BbCompletedTurnsResult;
  try {
    parsed = parseBbCompletedTurns(logOut.stdout, cursor.lastUsd ?? 0, cursor.lastSeq);
  } catch (err) {
    if (err instanceof RunnerError) {
      return baseOverlay !== undefined ? { overlay: baseOverlay } : {};
    }
    throw err;
  }

  const turnsNeedingCollector = parsed.turns.filter(
    (t) => !hasCompleteNativeReadings(t.nativeReadings),
  );
  let usage: ReturnType<typeof parseUsageReply>;
  if (options.usageCommand !== undefined && turnsNeedingCollector.length > 0) {
    const [executable, ...args] = options.usageCommand;
    const requestedIds = new Set(turnsNeedingCollector.map((t) => t.id));
    const contextMap = new Map<string, UsageTurnWindow>();
    for (const prev of cursor.recentTurns ?? []) {
      if (!requestedIds.has(prev.id)) {
        contextMap.set(prev.id, { id: prev.id, startedAt: prev.startedAt, endedAt: prev.endedAt });
      }
    }
    for (const t of parsed.turns) {
      if (!requestedIds.has(t.id)) {
        contextMap.set(t.id, { id: t.id, startedAt: t.startedAt, endedAt: t.endedAt });
      }
    }
    const contextTurns = Array.from(contextMap.values());
    const payload: UsageCommandInput = {
      thread: shown.id,
      ...(shown.providerId !== undefined ? { providerId: shown.providerId } : {}),
      ...(shown.providerThreadId !== undefined ? { providerThreadId: shown.providerThreadId } : {}),
      turns: turnsNeedingCollector.map(({ id, startedAt, endedAt }) => ({
        id,
        startedAt,
        endedAt,
      })),
      ...(contextTurns.length > 0 ? { contextTurns } : {}),
    };
    const usageOut = powers.process({
      executable,
      args,
      stdin: JSON.stringify(payload),
    });
    if (usageOut.exitCode === 0 && usageOut.stdout.trim().length > 0) {
      usage = parseUsageReply(usageOut.stdout);
    }
  }

  const work: RunnerWork[] = [];
  const addedTurns: BbRecentTurn[] = [];
  for (const turn of parsed.turns) {
    const fromCmd = usage?.readingsByTurn.get(turn.id);
    const readings: Partial<Record<UsageReadingKey, number>> = {
      ...(turn.nativeUsd !== undefined ? { usd: turn.nativeUsd } : {}),
      ...fromCmd,
      ...turn.nativeReadings,
    };
    const hasReadings = Object.keys(readings).length > 0;
    work.push({
      id: turn.id,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      ...(hasReadings ? { evidence: { readings } } : {}),
    });
    addedTurns.push({
      id: turn.id,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      hasAdapterUsd: fromCmd?.usd !== undefined || turn.nativeReadings?.usd !== undefined,
      ...(hasReadings ? { recorded: readings } : {}),
    });
  }

  const allRecentTurns = mergeRecentTurns(cursor.recentTurns, addedTurns);
  const updatedRecentById = new Map((allRecentTurns ?? []).map((t) => [t.id, t]));
  const lastTurn = allRecentTurns?.at(-1);

  for (const ev of parsed.trailingNativeUsageEvents ?? []) {
    const readings = ev.readings;
    if (readings === undefined || Object.keys(readings).length === 0) continue;
    const usageSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    const matched = updatedRecentById.get(ev.turnId);
    if (matched !== undefined) {
      const { delta, nextRecorded } = reconcileLateReadings(matched.recorded, readings);
      if (Object.keys(delta).length > 0) {
        work.push({
          id: `${matched.id}:cost:${usageSeq}`,
          startedAt: matched.startedAt,
          endedAt: matched.endedAt,
          evidence: { readings: delta },
        });
      }
      updatedRecentById.set(matched.id, {
        ...matched,
        hasAdapterUsd: matched.hasAdapterUsd || readings.usd !== undefined,
        recorded: nextRecorded,
      });
    } else if (options.usageCommand === undefined) {
      const at =
        ev.at ??
        (shown.updatedAt !== undefined ? formatIsoUtc(Math.trunc(shown.updatedAt)) : undefined);
      if (at !== undefined) {
        work.push({
          id: `${ev.turnId}:cost:${usageSeq}`,
          startedAt: at,
          endedAt: at,
          evidence: { readings },
        });
      }
    }
  }

  let hasUnconsumedTrailing = false;
  for (const ev of parsed.trailingNativeUsdEvents ?? []) {
    if (ev.deltaUsd <= 0) continue;
    const costSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    if (ev.turnId !== undefined) {
      const matched = updatedRecentById.get(ev.turnId);
      if (matched !== undefined) {
        if (!matched.hasAdapterUsd) {
          work.push({
            id: `${matched.id}:cost:${costSeq}`,
            startedAt: matched.startedAt,
            endedAt: matched.endedAt,
            evidence: { readings: { usd: ev.deltaUsd } },
          });
          updatedRecentById.set(matched.id, {
            ...matched,
            recorded: addRecordedUsd(matched.recorded, ev.deltaUsd),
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
      const currentLast = updatedRecentById.get(lastTurn.id) ?? lastTurn;
      if (!currentLast.hasAdapterUsd) {
        work.push({
          id: `${currentLast.id}:cost:${costSeq}`,
          startedAt: currentLast.startedAt,
          endedAt: currentLast.endedAt,
          evidence: { readings: { usd: ev.deltaUsd } },
        });
        updatedRecentById.set(currentLast.id, {
          ...currentLast,
          recorded: addRecordedUsd(currentLast.recorded, ev.deltaUsd),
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
  const persistedRecentTurns =
    allRecentTurns !== undefined
      ? allRecentTurns.map((t) => updatedRecentById.get(t.id) ?? t).slice(-MAX_RECENT_TURNS)
      : undefined;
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
  const nativeOverlay = mergeHolderOverlay(
    ...parsed.turns.map((t) => t.nativeHolder),
    ...(parsed.trailingNativeUsageEvents ?? []).map((ev) => ev.holder),
  );
  const overlay = mergeHolderOverlay(baseOverlay, usage?.holder, nativeOverlay);
  return {
    ...(work.length > 0 ? { work } : {}),
    ...(overlay !== undefined ? { overlay } : {}),
    cursor: nextCursor,
  };
}
