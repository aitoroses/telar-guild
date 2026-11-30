import { RunnerError, type RunnerReadings, type RunnerState, type RunnerWork } from "telar/spec";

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
  readonly providerId?: string | undefined;
}

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (o: Rec, k: string): string | undefined =>
  typeof o[k] === "string" && o[k].length > 0 ? o[k] : undefined;
const optNum = (o: Rec, k: string): number | undefined =>
  typeof o[k] === "number" && Number.isFinite(o[k]) ? o[k] : undefined;

function toIsoTime(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  if (typeof value === "string" && value.length > 0 && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  return undefined;
}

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
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new RunnerError("RUNNER_ERROR", `bb thread ${op} returned invalid JSON: ${String(err)}`);
  }
  if (!isRec(parsed)) {
    throw new RunnerError("RUNNER_ERROR", `bb thread ${op} did not return a JSON object`);
  }
  return isRec(parsed["thread"]) ? parsed["thread"] : parsed;
}

export function parseBbSpawn(stdout: string): { readonly id: string } {
  const id = optStr(parseThreadObj(stdout, "spawn"), "id");
  if (id === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb thread spawn reply missing thread id");
  }
  return { id };
}

export function parseBbShow(stdout: string, fallbackId: string): BbShowResult {
  const t = parseThreadObj(stdout, "show");
  const id = optStr(t, "id") ?? fallbackId;
  const providerId = optStr(t, "providerId");
  const ended =
    (t["archivedAt"] !== undefined && t["archivedAt"] !== null) ||
    (t["deletedAt"] !== undefined && t["deletedAt"] !== null);
  if (ended) {
    return { id, state: "ended", ...(providerId !== undefined ? { providerId } : {}) };
  }
  const status = optStr(t, "status");
  let state: RunnerState;
  if (status === "active") {
    state = "working";
  } else if (status === "idle" || status === "error") {
    state = "idle";
  } else {
    throw new RunnerError(
      "RUNNER_ERROR",
      `bb thread show returned unexpected status: ${String(status)}`,
    );
  }
  return { id, state, ...(providerId !== undefined ? { providerId } : {}) };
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

/**
 * Extracts completed turns from `bb thread log <ref> --json` when bb emits completion events.
 * Converts numeric ms timestamps to ISO, pairs `turn/started` with completion, and skips any
 * item whose times are unknown. Omits unknown readings (never 0).
 */
export function parseBbLogWork(stdout: string, threadId: string): readonly RunnerWork[] {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return [];
  const parsed: unknown = JSON.parse(trimmed);
  if (!Array.isArray(parsed)) return [];
  const out: RunnerWork[] = [];
  let lastTurnStartedAt: string | undefined;
  for (const raw of parsed) {
    if (!isRec(raw)) continue;
    const type = optStr(raw, "type");
    if (type === "turn/started") {
      lastTurnStartedAt = toIsoTime(raw["createdAt"]);
      continue;
    }
    if (type !== "turn/completed" && type !== "provider/turn/completed") continue;
    const seq = optNum(raw, "seq");
    const id =
      optStr(raw, "id") ?? (seq !== undefined ? `${threadId}:seq:${String(seq)}` : undefined);
    const data = isRec(raw["data"]) ? raw["data"] : {};
    const startedAt = toIsoTime(data["startedAt"]) ?? lastTurnStartedAt;
    const endedAt = toIsoTime(data["endedAt"]) ?? toIsoTime(raw["createdAt"]);
    lastTurnStartedAt = undefined;
    if (id === undefined || startedAt === undefined || endedAt === undefined) continue;
    out.push({ id, startedAt, endedAt, readings: extractLogReadings(data) });
  }
  return out;
}
