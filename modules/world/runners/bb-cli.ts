import type { RunnerReadings, RunnerState, RunnerWork } from "telar/spec";

export const BB_DEFAULT_BIN = "bb";

export interface BbSpawnSpec {
  readonly title: string;
  readonly project?: string | undefined;
  readonly environment?: string | undefined;
  readonly parentThread?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
}

export interface BbShowResult {
  readonly id: string;
  readonly state: RunnerState;
  readonly completedTurns?: number | undefined;
  readonly providerId?: string | undefined;
  readonly model?: string | undefined;
}

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (o: Rec, k: string): string | undefined =>
  typeof o[k] === "string" && o[k].length > 0 ? o[k] : undefined;
const optNum = (o: Rec, k: string): number | undefined =>
  typeof o[k] === "number" && Number.isFinite(o[k]) ? o[k] : undefined;

export const bbThreadTitle = (installation: string, seat: string, role: string): string =>
  `telar ${installation} ${seat} · ${role}`;

export function bbSpawnArgs(spec: BbSpawnSpec): readonly string[] {
  const args = ["thread", "spawn", "--json", "--title", spec.title];
  const flags = [
    ["--project", spec.project],
    ["--environment", spec.environment],
    ["--parent-thread", spec.parentThread],
    ["--provider", spec.provider],
    ["--model", spec.model],
    ["--reasoning-level", spec.effort],
  ] as const;
  for (const [flag, val] of flags) if (val !== undefined) args.push(flag, val);
  return [...args, "--prompt-file", "-"];
}

export const bbTellArgs = (id: string): readonly string[] => [
  "thread",
  "tell",
  id,
  "--mode",
  "queue",
  "--message-file",
  "-",
];
export const bbShowArgs = (id: string): readonly string[] => ["thread", "show", id, "--json"];
export const bbLogArgs = (id: string): readonly string[] => ["thread", "log", id, "--json"];
export const bbArchiveArgs = (id: string): readonly string[] => ["thread", "archive", id, "--json"];

function parseThreadObj(stdout: string, op: string): Rec {
  const parsed: unknown = JSON.parse(stdout);
  if (!isRec(parsed)) throw new Error(`bb thread ${op} did not return a JSON object`);
  return isRec(parsed["thread"]) ? parsed["thread"] : parsed;
}

export function parseBbSpawn(stdout: string): { readonly id: string } {
  const id = optStr(parseThreadObj(stdout, "spawn"), "id");
  if (id === undefined) throw new Error("bb thread spawn reply missing thread id");
  return { id };
}

export function parseBbShow(stdout: string, fallbackId: string): BbShowResult {
  const t = parseThreadObj(stdout, "show");
  const status = optStr(t, "status");
  const archived = t["archivedAt"] !== undefined && t["archivedAt"] !== null;
  const state: RunnerState =
    archived || status === "archived" || status === "deleted" || status === "ended"
      ? "ended"
      : status === "idle"
        ? "idle"
        : "working";
  const completedTurns = optNum(t, "completedTurns");
  const providerId = optStr(t, "providerId");
  const model = optStr(t, "model");
  return {
    id: optStr(t, "id") ?? fallbackId,
    state,
    ...(completedTurns !== undefined ? { completedTurns } : {}),
    ...(providerId !== undefined ? { providerId } : {}),
    ...(model !== undefined ? { model } : {}),
  };
}

const USAGE_KEYS: Readonly<Record<string, string>> = {
  inputTokens: "tokens.input",
  input_tokens: "tokens.input",
  outputTokens: "tokens.output",
  output_tokens: "tokens.output",
  cacheReadInputTokens: "tokens.cacheRead",
  cache_read_input_tokens: "tokens.cacheRead",
  cacheCreationInputTokens: "tokens.cacheWrite",
  cache_creation_input_tokens: "tokens.cacheWrite",
};

function extractLogReadings(data: Rec): RunnerReadings {
  const out: Record<string, number> = {};
  const usd = optNum(data, "costUsd") ?? optNum(data, "totalCostUsd") ?? optNum(data, "usd");
  if (usd !== undefined) out["usd"] = usd;
  const durationMs = optNum(data, "durationMs");
  if (durationMs !== undefined) out["durationMs"] = durationMs;
  const usage = isRec(data["usage"]) ? data["usage"] : undefined;
  if (usage !== undefined) {
    for (const [src, dst] of Object.entries(USAGE_KEYS)) {
      const value = optNum(usage, src);
      if (value !== undefined) out[dst] = value;
    }
  }
  return out;
}

/** Extracts completed turns from `bb thread log <ref> --json`; omits unknown readings (never 0). */
export function parseBbLogWork(stdout: string, threadId: string): readonly RunnerWork[] {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return [];
  const parsed: unknown = JSON.parse(trimmed);
  if (!Array.isArray(parsed)) return [];
  const out: RunnerWork[] = [];
  for (const raw of parsed) {
    if (!isRec(raw)) continue;
    const type = optStr(raw, "type");
    if (type !== "turn/completed" && type !== "provider/turn/completed") continue;
    const seq = optNum(raw, "seq");
    const id =
      optStr(raw, "id") ?? (seq !== undefined ? `${threadId}:seq:${String(seq)}` : undefined);
    if (id === undefined) continue;
    const at = optStr(raw, "createdAt") ?? "1970-01-01T00:00:00Z";
    const data = isRec(raw["data"]) ? raw["data"] : {};
    out.push({
      id,
      startedAt: optStr(data, "startedAt") ?? at,
      endedAt: optStr(data, "endedAt") ?? at,
      readings: extractLogReadings(data),
    });
  }
  return out;
}
