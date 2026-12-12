/**
 * Pure transcript JSONL decoders (Claude, Codex, Antigravity) and turn-window
 * attribution for bb-hosted seats. No filesystem, process, or network access.
 */

import { parseIsoUtc } from "telar/spec";
import { isRec, optStr, type Rec } from "./bb-cli.ts";
import { calculateUsageUsd, type UsageTokens } from "../pricing/index.ts";

export interface TranscriptUsageEntry {
  readonly timestampMs: number;
  readonly model: string;
  readonly speed?: string | undefined;
  readonly tokens: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite5m: number;
    readonly cacheWrite1h: number;
  };
}

export interface TurnWindowInput {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
}

export interface AttributedTranscriptUsage {
  readonly holder?: { readonly model: string } | undefined;
  readonly readingsByTurn: ReadonlyMap<string, Readonly<Record<string, number>>>;
}

const ISO_TS_RE =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:(Z)|([+-])(\d{2}):?(\d{2}))$/i;
const TURN_SKEW_MS = 2_000;

const optNonNegNum = (o: Rec, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
};

const hasAny = (...vals: readonly (number | undefined)[]): boolean =>
  vals.some((v) => v !== undefined);

const mkEntry = (
  timestampMs: number,
  model: string,
  input: number,
  output: number,
  cacheRead = 0,
  cacheWrite5m = 0,
  cacheWrite1h = 0,
  speed?: string,
): TranscriptUsageEntry => ({
  timestampMs,
  model,
  ...(speed !== undefined ? { speed } : {}),
  tokens: { input, output, cacheRead, cacheWrite5m, cacheWrite1h },
});

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== "string") return undefined;
  const m = ISO_TS_RE.exec(value.trim());
  if (m === null) return undefined;
  const frac = m[3] !== undefined ? `.${m[3].slice(0, 3).padEnd(3, "0")}` : "";
  const base = parseIsoUtc(`${m[1]}T${m[2]}${frac}Z`);
  if (base === undefined || m[4] !== undefined) return base;
  const [oh, om] = [Number(m[6]), Number(m[7])];
  return oh > 23 || om > 59 ? undefined : base - (m[5] === "-" ? -1 : 1) * (oh * 60 + om) * 60_000;
}

function parseJsonlRecords(jsonl: string): readonly Rec[] {
  const out: Rec[] = [];
  for (const rawLine of jsonl.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRec(parsed)) out.push(parsed);
    } catch {
      // Skip malformed JSONL lines.
    }
  }
  return out;
}

export function parseClaudeTranscript(jsonl: string): readonly TranscriptUsageEntry[] {
  const byKey = new Map<string, TranscriptUsageEntry>();
  const records = parseJsonlRecords(jsonl);
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec === undefined || optStr(rec, "type") !== "assistant") continue;
    const timestampMs = parseTimestampMs(rec["timestamp"]);
    const msg = rec["message"];
    if (timestampMs === undefined || !isRec(msg)) continue;
    const model = optStr(msg, "model");
    const usage = msg["usage"];
    if (model === undefined || !isRec(usage)) continue;

    const rawIn = optNonNegNum(usage, "input_tokens");
    const rawOut = optNonNegNum(usage, "output_tokens");
    const rawRead = optNonNegNum(usage, "cache_read_input_tokens");
    const rawWriteTotal = optNonNegNum(usage, "cache_creation_input_tokens");
    const cc = isRec(usage["cache_creation"]) ? usage["cache_creation"] : undefined;
    const raw5m = cc !== undefined ? optNonNegNum(cc, "ephemeral_5m_input_tokens") : undefined;
    const raw1h = cc !== undefined ? optNonNegNum(cc, "ephemeral_1h_input_tokens") : undefined;
    if (!hasAny(rawIn, rawOut, rawRead, rawWriteTotal, raw5m, raw1h)) continue;

    let cacheWrite5m = raw5m ?? 0;
    const cacheWrite1h = raw1h ?? 0;
    if (raw5m !== undefined || raw1h !== undefined) {
      if (rawWriteTotal !== undefined && rawWriteTotal > cacheWrite5m + cacheWrite1h) {
        cacheWrite5m += rawWriteTotal - (cacheWrite5m + cacheWrite1h);
      }
    } else {
      cacheWrite5m = rawWriteTotal ?? 0;
    }

    const input = rawIn ?? 0;
    const output = rawOut ?? 0;
    const cacheRead = rawRead ?? 0;
    if (input + output + cacheRead + cacheWrite5m + cacheWrite1h === 0) continue;

    const speed = optStr(usage, "speed");
    const messageId = optStr(msg, "id");
    const key = messageId !== undefined ? `id:${messageId}` : `anon:${i}`;
    byKey.delete(key);
    byKey.set(
      key,
      mkEntry(timestampMs, model, input, output, cacheRead, cacheWrite5m, cacheWrite1h, speed),
    );
  }
  return Array.from(byKey.values());
}

interface CodexCounters {
  readonly input: number;
  readonly cached: number;
  readonly output: number;
}

const readCodexCounters = (rec: unknown): CodexCounters | undefined => {
  if (!isRec(rec)) return undefined;
  const input = optNonNegNum(rec, "input_tokens");
  const cached = optNonNegNum(rec, "cached_input_tokens");
  const output = optNonNegNum(rec, "output_tokens");
  return hasAny(input, cached, output)
    ? { input: input ?? 0, cached: cached ?? 0, output: output ?? 0 }
    : undefined;
};

function extractCodexTurnModel(payload: Rec): string | undefined {
  const direct = optStr(payload, "model");
  if (direct !== undefined) return direct;
  const collab = isRec(payload["collaboration_mode"]) ? payload["collaboration_mode"] : undefined;
  const settings =
    collab !== undefined && isRec(collab["settings"]) ? collab["settings"] : undefined;
  return settings !== undefined ? optStr(settings, "model") : undefined;
}

const addCounters = (a: CodexCounters, b: CodexCounters): CodexCounters => ({
  input: a.input + b.input,
  cached: a.cached + b.cached,
  output: a.output + b.output,
});

function codexDelta(
  prev: CodexCounters | undefined,
  total: CodexCounters | undefined,
  last: CodexCounters | undefined,
): { readonly delta?: CodexCounters | undefined; readonly nextPrev?: CodexCounters | undefined } {
  if (total === undefined) {
    if (last === undefined) return { nextPrev: prev };
    return { delta: last, nextPrev: prev === undefined ? last : addCounters(prev, last) };
  }
  if (prev === undefined) return { delta: total, nextPrev: total };
  if (total.input === prev.input && total.cached === prev.cached && total.output === prev.output) {
    return { nextPrev: total };
  }
  if (total.input >= prev.input && total.cached >= prev.cached && total.output >= prev.output) {
    return {
      delta: {
        input: total.input - prev.input,
        cached: total.cached - prev.cached,
        output: total.output - prev.output,
      },
      nextPrev: total,
    };
  }
  return { delta: last ?? total, nextPrev: total };
}

export function parseCodexTranscript(jsonl: string): readonly TranscriptUsageEntry[] {
  const records = parseJsonlRecords(jsonl);
  const rawEvents: {
    readonly timestampMs: number;
    readonly idx: number;
    readonly model?: string | undefined;
    readonly total?: CodexCounters | undefined;
    readonly last?: CodexCounters | undefined;
  }[] = [];
  let currentModel: string | undefined;

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    const payload = rec?.["payload"];
    if (rec === undefined || !isRec(payload)) continue;
    const type = optStr(rec, "type");
    if (type === "session_meta") {
      currentModel = optStr(payload, "model") ?? currentModel;
    } else if (type === "turn_context") {
      currentModel = extractCodexTurnModel(payload) ?? currentModel;
    } else if (type === "event_msg" && optStr(payload, "type") === "token_count") {
      const info = payload["info"];
      const timestampMs = parseTimestampMs(rec["timestamp"]);
      if (!isRec(info) || timestampMs === undefined) continue;
      const model = optStr(payload, "model") ?? optStr(info, "model") ?? currentModel;
      const total = readCodexCounters(info["total_token_usage"]);
      const last = readCodexCounters(info["last_token_usage"]);
      if (total !== undefined || last !== undefined) {
        rawEvents.push({ timestampMs, idx: i, model, total, last });
      }
    }
  }

  rawEvents.sort((a, b) => a.timestampMs - b.timestampMs || a.idx - b.idx);
  const entries: TranscriptUsageEntry[] = [];
  let prev: CodexCounters | undefined;
  for (const ev of rawEvents) {
    const step = codexDelta(prev, ev.total, ev.last);
    prev = step.nextPrev;
    const d = step.delta;
    if (
      ev.model === undefined ||
      d === undefined ||
      (d.input === 0 && d.cached === 0 && d.output === 0)
    ) {
      continue;
    }
    entries.push(
      mkEntry(ev.timestampMs, ev.model, Math.max(0, d.input - d.cached), d.output, d.cached),
    );
  }
  return entries;
}

export function parseAntigravityTranscript(jsonl: string): readonly TranscriptUsageEntry[] {
  const entries: TranscriptUsageEntry[] = [];
  for (const rec of parseJsonlRecords(jsonl)) {
    const stepType = optStr(rec, "type") ?? optStr(rec, "step_type");
    if (stepType !== "PLANNER_RESPONSE" && stepType !== "CORTEX_STEP_TYPE_PLANNER_RESPONSE") {
      continue;
    }
    const inner = isRec(rec["planner_response"]) ? rec["planner_response"] : rec;
    const usage = isRec(inner["usage"])
      ? inner["usage"]
      : isRec(rec["usage"])
        ? rec["usage"]
        : inner;
    const meta = isRec(rec["metadata"]) ? rec["metadata"] : undefined;
    const timestampMs = parseTimestampMs(
      rec["created_at"] ?? inner["created_at"] ?? meta?.["created_at"] ?? rec["timestamp"],
    );
    const model =
      optStr(inner, "model") ??
      optStr(rec, "model") ??
      (meta !== undefined ? optStr(meta, "model") : undefined);
    if (timestampMs === undefined || model === undefined) continue;

    const rawIn = optNonNegNum(usage, "input_tokens");
    const rawOut = optNonNegNum(usage, "output_tokens");
    const rawRead = optNonNegNum(usage, "cache_read_tokens");
    const rawWrite = optNonNegNum(usage, "cache_write_tokens");
    const input = rawIn ?? 0;
    const output = rawOut ?? 0;
    const cacheRead = rawRead ?? 0;
    const cacheWrite = rawWrite ?? 0;
    if (input + output + cacheRead + cacheWrite === 0) continue;
    entries.push(mkEntry(timestampMs, model, input, output, cacheRead, cacheWrite));
  }
  return entries;
}

interface TurnBucket {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly origIdx: number;
  winStart: number;
  winEnd: number;
  count: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  usd: number;
  allPriced: boolean;
}

function findWindow(windows: readonly TurnBucket[], timestampMs: number): TurnBucket | undefined {
  let lo = 0;
  let hi = windows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const w = windows[mid];
    if (w === undefined) return undefined;
    if (timestampMs < w.winStart) hi = mid - 1;
    else if (timestampMs >= w.winEnd) lo = mid + 1;
    else return w;
  }
  return undefined;
}

export function attributeTranscriptUsage(
  turns: readonly TurnWindowInput[],
  entries: readonly TranscriptUsageEntry[],
): AttributedTranscriptUsage {
  const windows: TurnBucket[] = [];
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    if (turn === undefined) continue;
    const startMs = parseTimestampMs(turn.startedAt);
    const rawEndMs = parseTimestampMs(turn.endedAt);
    if (startMs === undefined || rawEndMs === undefined) continue;
    const endMs = Math.max(startMs, rawEndMs);
    windows.push({
      id: turn.id,
      startMs,
      endMs,
      origIdx: i,
      winStart: startMs - TURN_SKEW_MS,
      winEnd: endMs + TURN_SKEW_MS,
      count: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      usd: 0,
      allPriced: true,
    });
  }

  windows.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.origIdx - b.origIdx);
  for (let i = 0; i < windows.length - 1; i++) {
    const curr = windows[i];
    const next = windows[i + 1];
    if (curr !== undefined && next !== undefined && curr.winEnd > next.winStart) {
      const split = Math.max(
        curr.winStart,
        Math.min(next.winEnd, (curr.winEnd + next.winStart) / 2),
      );
      curr.winEnd = split;
      next.winStart = split;
      next.winEnd = Math.max(next.winEnd, split);
    }
  }

  let latestMs: number | undefined;
  let latestModel: string | undefined;
  for (const entry of entries) {
    const w = findWindow(windows, entry.timestampMs);
    if (w === undefined) continue;
    const t: UsageTokens = entry.tokens;
    w.count += 1;
    w.input += t.input;
    w.output += t.output;
    w.cacheRead += t.cacheRead ?? 0;
    w.cacheWrite += (t.cacheWrite5m ?? 0) + (t.cacheWrite1h ?? 0);
    const usd = calculateUsageUsd(
      entry.model,
      t,
      entry.speed !== undefined ? { speed: entry.speed } : undefined,
    );
    if (usd === undefined) w.allPriced = false;
    else w.usd += usd;
    if (latestMs === undefined || entry.timestampMs >= latestMs) {
      latestMs = entry.timestampMs;
      latestModel = entry.model;
    }
  }

  const readingsByTurn = new Map<string, Readonly<Record<string, number>>>();
  for (const w of windows) {
    if (w.count === 0) continue;
    readingsByTurn.set(w.id, {
      "tokens.input": w.input,
      "tokens.output": w.output,
      ...(w.cacheRead > 0 ? { "tokens.cacheRead": w.cacheRead } : {}),
      ...(w.cacheWrite > 0 ? { "tokens.cacheWrite": w.cacheWrite } : {}),
      ...(w.allPriced ? { usd: Number(w.usd.toFixed(10)) } : {}),
    });
  }
  return latestModel !== undefined
    ? { holder: { model: latestModel }, readingsByTurn }
    : { readingsByTurn };
}
