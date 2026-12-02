import type { RunnerHolder, WorldPowers } from "telar/spec";
import { isRec } from "./bb-cli.ts";
import type { BbProviderThreadIdRank, BbTranscriptHomes } from "./bb-log.ts";
import type { BbOptions } from "./bb-options.ts";

export interface BbHolderOverlay {
  readonly model?: string | undefined;
  readonly account?: string | undefined;
  readonly runtime?: string | undefined;
}

export const MAX_RECENT_TURNS = 32;

export interface BbRecentTurn {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly hasFixedUsd: boolean;
  readonly recordedKeys?: readonly string[] | undefined;
  readonly recordedUsd?: number | undefined;
}

export interface BbPollCursor {
  readonly updatedAt?: string | undefined;
  readonly lastSeq?: number | undefined;
  readonly lastUsd?: number | undefined;
  readonly recentTurns?: readonly BbRecentTurn[] | undefined;
  readonly providerThreadId?: string | undefined;
  readonly providerThreadIdRank?: BbProviderThreadIdRank | undefined;
  readonly transcriptHomes?: BbTranscriptHomes | undefined;
  readonly hasEvictedFixedUsd?: boolean | undefined;
}

const USAGE_READING_KEYS: ReadonlySet<string> = new Set([
  "usd",
  "tokens.input",
  "tokens.output",
  "tokens.cacheRead",
  "tokens.cacheWrite",
]);

const TRANSCRIPT_FAMILIES = ["claude", "codex", "antigravity"] as const;

export const nonEmptyStr = (v: unknown): string | undefined =>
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
    const rawKeys = item["recordedKeys"];
    const recordedKeys = Array.isArray(rawKeys)
      ? rawKeys.filter((k): k is string => typeof k === "string" && USAGE_READING_KEYS.has(k))
      : [];
    const rawUsd = item["recordedUsd"];
    const recordedUsd =
      typeof rawUsd === "number" && Number.isFinite(rawUsd) && rawUsd >= 0 ? rawUsd : undefined;
    turns.push({
      id,
      startedAt,
      endedAt,
      hasFixedUsd: item["hasFixedUsd"] === true || item["hasAdapterUsd"] === true,
      ...(recordedKeys.length > 0 ? { recordedKeys } : {}),
      ...(recordedUsd !== undefined ? { recordedUsd } : {}),
    });
  }
  return turns.length > 0 ? turns.slice(-MAX_RECENT_TURNS) : undefined;
}

function parseTranscriptHomes(raw: string | undefined): BbTranscriptHomes | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRec(parsed)) return undefined;
  const homes: Partial<Record<(typeof TRANSCRIPT_FAMILIES)[number], string>> = {};
  let count = 0;
  for (const family of TRANSCRIPT_FAMILIES) {
    const val = nonEmptyStr(parsed[family]);
    if (val !== undefined) {
      homes[family] = val;
      count += 1;
    }
  }
  return count > 0 ? homes : undefined;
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

function parseProviderThreadIdRank(raw: string | undefined): BbProviderThreadIdRank | undefined {
  return raw === "provider" || raw === "session" || raw === "generic" ? raw : undefined;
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
  const providerThreadId = nonEmptyStr(holder["pollProviderThreadId"]);
  const providerThreadIdRank =
    providerThreadId !== undefined
      ? parseProviderThreadIdRank(holder["pollProviderThreadIdRank"])
      : undefined;
  const transcriptHomes = parseTranscriptHomes(holder["pollTranscriptHomes"]);
  const hasEvictedFixedUsd = holder["pollEvictedFixedUsd"] === "1" ? true : undefined;
  return {
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(lastSeq !== undefined ? { lastSeq } : {}),
    ...(lastUsd !== undefined ? { lastUsd } : {}),
    ...(recentTurns !== undefined ? { recentTurns } : {}),
    ...(providerThreadId !== undefined ? { providerThreadId } : {}),
    ...(providerThreadIdRank !== undefined ? { providerThreadIdRank } : {}),
    ...(transcriptHomes !== undefined ? { transcriptHomes } : {}),
    ...(hasEvictedFixedUsd !== undefined ? { hasEvictedFixedUsd } : {}),
  };
}

export function cursorHolderFields(
  thread: string,
  cursor: BbPollCursor,
  resetFromOldThread: boolean,
): Readonly<Record<string, string>> {
  const hasRecentTurns = cursor.recentTurns !== undefined && cursor.recentTurns.length > 0;
  const hasTranscriptHomes =
    cursor.transcriptHomes !== undefined && Object.keys(cursor.transcriptHomes).length > 0;
  const hasAny =
    resetFromOldThread ||
    cursor.updatedAt !== undefined ||
    cursor.lastSeq !== undefined ||
    cursor.lastUsd !== undefined ||
    hasRecentTurns ||
    cursor.providerThreadId !== undefined ||
    hasTranscriptHomes ||
    cursor.hasEvictedFixedUsd === true;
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
    ...(cursor.providerThreadId !== undefined
      ? { pollProviderThreadId: cursor.providerThreadId }
      : resetFromOldThread
        ? { pollProviderThreadId: "" }
        : {}),
    ...(cursor.providerThreadId !== undefined && cursor.providerThreadIdRank !== undefined
      ? { pollProviderThreadIdRank: cursor.providerThreadIdRank }
      : resetFromOldThread
        ? { pollProviderThreadIdRank: "" }
        : {}),
    ...(hasTranscriptHomes
      ? { pollTranscriptHomes: JSON.stringify(cursor.transcriptHomes) }
      : resetFromOldThread
        ? { pollTranscriptHomes: "{}" }
        : {}),
    ...(cursor.hasEvictedFixedUsd === true
      ? { pollEvictedFixedUsd: "1" }
      : resetFromOldThread
        ? { pollEvictedFixedUsd: "" }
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
