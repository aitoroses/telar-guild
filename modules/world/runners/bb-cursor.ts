import type { RunnerHolder, WorldPowers } from "telar/spec";
import type { BbHolderOverlay, BbOptions } from "./bb-options.ts";
import { USAGE_READING_KEYS, type BbUsageReadings, type UsageReadingKey } from "./bb-turns.ts";

export const MAX_RECENT_TURNS = 32;

export interface BbRecentTurn {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly hasAdapterUsd: boolean;
  readonly recorded?: BbUsageReadings | undefined;
}

export interface BbPollCursor {
  readonly updatedAt?: string | undefined;
  readonly lastSeq?: number | undefined;
  readonly lastUsd?: number | undefined;
  readonly recentTurns?: readonly BbRecentTurn[] | undefined;
}

const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const nonEmptyStr = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim().length > 0 ? v : undefined;

function parseNonNegInt(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function parseNonNegNum(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function parseRecordedReadings(raw: unknown): BbUsageReadings | undefined {
  if (!isRec(raw)) return undefined;
  const clean: Partial<Record<UsageReadingKey, number>> = {};
  for (const key of USAGE_READING_KEYS) {
    const val = raw[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      clean[key] = val;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export function readSeatHolder(
  ref: string,
  powers: Pick<WorldPowers, "read">,
): Readonly<Record<string, string>> | undefined {
  for (const seat of powers.read.seats()) {
    if (seat.phase === "active" && seat.holder?.["thread"] === ref) {
      return seat.holder;
    }
  }
  return undefined;
}

export function holderOverlayFrom(
  holder: Readonly<Record<string, string>> | undefined,
): BbHolderOverlay | undefined {
  if (holder === undefined) return undefined;
  const model = nonEmptyStr(holder["model"]);
  const account = nonEmptyStr(holder["account"]);
  const runtime = nonEmptyStr(holder["runtime"]);
  if (model === undefined && account === undefined && runtime === undefined) return undefined;
  return {
    ...(model !== undefined ? { model } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(runtime !== undefined ? { runtime } : {}),
  };
}

export function mergeHolderOverlay(
  ...layers: readonly (BbHolderOverlay | undefined)[]
): BbHolderOverlay | undefined {
  let model: string | undefined;
  let account: string | undefined;
  let runtime: string | undefined;
  for (const layer of layers) {
    if (layer === undefined) continue;
    if (layer.model !== undefined) model = layer.model;
    if (layer.account !== undefined) account = layer.account;
    if (layer.runtime !== undefined) runtime = layer.runtime;
  }
  if (model === undefined && account === undefined && runtime === undefined) return undefined;
  return {
    ...(model !== undefined ? { model } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(runtime !== undefined ? { runtime } : {}),
  };
}

function parseRecentTurns(raw: string | undefined): readonly BbRecentTurn[] | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const turns: BbRecentTurn[] = [];
  for (const item of parsed) {
    if (!isRec(item)) continue;
    const id = nonEmptyStr(item["id"]);
    const startedAt = nonEmptyStr(item["startedAt"]);
    const endedAt = nonEmptyStr(item["endedAt"]);
    if (id === undefined || startedAt === undefined || endedAt === undefined) continue;
    const recorded = parseRecordedReadings(item["recorded"]);
    turns.push({
      id,
      startedAt,
      endedAt,
      hasAdapterUsd: item["hasAdapterUsd"] === true,
      ...(recorded !== undefined ? { recorded } : {}),
    });
  }
  return turns.length > 0 ? turns.slice(-MAX_RECENT_TURNS) : undefined;
}

export function mergeRecentTurns(
  existing: readonly BbRecentTurn[] | undefined,
  added: readonly BbRecentTurn[],
): readonly BbRecentTurn[] | undefined {
  if (added.length === 0) return existing;
  const byId = new Map<string, BbRecentTurn>();
  for (const t of existing ?? []) byId.set(t.id, t);
  for (const t of added) {
    byId.delete(t.id);
    byId.set(t.id, t);
  }
  return Array.from(byId.values());
}

export function readPollCursor(
  ref: string,
  holder: Readonly<Record<string, string>> | undefined,
): BbPollCursor {
  if (holder === undefined) return {};
  const pollThread = nonEmptyStr(holder["pollThread"]);
  if (pollThread !== undefined && pollThread !== ref) return {};
  const updatedAt = nonEmptyStr(holder["pollUpdatedAt"]);
  const lastSeq = parseNonNegInt(holder["pollLastSeq"]);
  const lastUsd = parseNonNegNum(holder["pollLastUsd"]);
  const recentTurns = parseRecentTurns(holder["pollRecentTurns"]);
  return {
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(lastSeq !== undefined ? { lastSeq } : {}),
    ...(lastUsd !== undefined ? { lastUsd } : {}),
    ...(recentTurns !== undefined ? { recentTurns } : {}),
  };
}

export function cursorHolderFields(
  thread: string,
  cursor: BbPollCursor,
  resetFromOldThread: boolean,
): Readonly<Record<string, string>> {
  const hasRecentTurns = cursor.recentTurns !== undefined && cursor.recentTurns.length > 0;
  const hasAny =
    resetFromOldThread ||
    cursor.updatedAt !== undefined ||
    cursor.lastSeq !== undefined ||
    cursor.lastUsd !== undefined ||
    hasRecentTurns;
  if (!hasAny) return {};
  return {
    pollThread: thread,
    ...(cursor.updatedAt !== undefined ? { pollUpdatedAt: cursor.updatedAt } : {}),
    ...(cursor.lastSeq !== undefined
      ? { pollLastSeq: String(cursor.lastSeq) }
      : resetFromOldThread
        ? { pollLastSeq: "0" }
        : {}),
    ...(cursor.lastUsd !== undefined
      ? { pollLastUsd: String(cursor.lastUsd) }
      : resetFromOldThread
        ? { pollLastUsd: "0" }
        : {}),
    ...(hasRecentTurns
      ? { pollRecentTurns: JSON.stringify(cursor.recentTurns) }
      : resetFromOldThread
        ? { pollRecentTurns: "[]" }
        : {}),
  };
}

export function buildHolder(
  thread: string,
  options: BbOptions,
  providerId?: string,
  overlay?: BbHolderOverlay,
  extra?: Readonly<Record<string, string>>,
): RunnerHolder {
  const provider = providerId ?? options.provider;
  const model = overlay?.model ?? options.model;
  return {
    ...extra,
    runner: "bb",
    thread,
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(options.effort !== undefined ? { effort: options.effort } : {}),
    ...(overlay?.account !== undefined ? { account: overlay.account } : {}),
    ...(overlay?.runtime !== undefined ? { runtime: overlay.runtime } : {}),
  };
}
