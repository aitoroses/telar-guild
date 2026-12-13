import { RunnerError, type Read, type RunnerSeatRef, type RunnerState } from "telar/spec";

export const BB_DEFAULT_BIN = "bb";

export interface BbShowResult {
  readonly id: string;
  readonly state: RunnerState;
  readonly providerId?: string | undefined;
  readonly updatedAt?: number | undefined;
  readonly workspacePath?: string | undefined;
}

export type Rec = Readonly<Record<string, unknown>>;
export const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const optStr = (o: Rec, k: string): string | undefined =>
  typeof o[k] === "string" && o[k].length > 0 ? o[k] : undefined;
export const optNum = (o: Rec, k: string): number | undefined => {
  const v = o[k];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
};

function shortTitle(raw: string | undefined, max = 48): string | undefined {
  if (raw === undefined) return undefined;
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length === 0) return undefined;
  const chars = Array.from(clean);
  return chars.length <= max
    ? clean
    : `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`;
}

export function bbThreadTitle(seat: RunnerSeatRef, read: Read): string {
  const { binding, role, installation } = seat;
  if (binding.kind === "case") {
    const data = read.case(binding.case_id)?.data;
    const proj = data !== undefined ? optStr(data, "project") : undefined;
    const area = data !== undefined ? optStr(data, "area") : undefined;
    const title = shortTitle(data !== undefined ? optStr(data, "title") : undefined, 48);
    if (proj !== undefined && title !== undefined) {
      return `${role} · ${proj} · ${binding.case_id}: ${title}`;
    }
    if (proj !== undefined) return `${role} · ${proj} · ${binding.case_id}`;
    if (area !== undefined && title !== undefined) {
      return `${role} · ${area} · ${binding.case_id}: ${title}`;
    }
    return `${role} · ${binding.case_id}`;
  }
  if (binding.kind === "field") return `${role} · ${binding.value}`;
  if (binding.kind === "ancestor") {
    const data = read.case(binding.case_id)?.data;
    const area = data !== undefined ? optStr(data, "area") : undefined;
    return `${role} · ${area ?? binding.case_id}`;
  }
  return `${installation} · ${role}`;
}

export const bbLogArgs = (id: string, afterSeq?: number): readonly string[] =>
  afterSeq !== undefined
    ? ["thread", "log", id, "--json", "--after-seq", String(afterSeq), "--all"]
    : ["thread", "log", id, "--json", "--all"];
export const bbArchiveArgs = (id: string): readonly string[] => ["thread", "archive", id, "--json"];

function parseJsonRoot(stdout: string, cmd: string): Rec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new RunnerError("RUNNER_ERROR", `${cmd} returned invalid JSON: ${String(err)}`);
  }
  if (!isRec(parsed)) {
    throw new RunnerError("RUNNER_ERROR", `${cmd} did not return a JSON object`);
  }
  return parsed;
}

export function parseBbShow(stdout: string, fallbackId: string): BbShowResult {
  const root = parseJsonRoot(stdout, "bb thread show");
  const t = isRec(root["thread"]) ? root["thread"] : root;
  const env = isRec(root["environment"])
    ? root["environment"]
    : isRec(t["environment"])
      ? t["environment"]
      : undefined;
  const rawWorkspace = env !== undefined ? optStr(env, "path") : undefined;
  const workspacePath =
    rawWorkspace !== undefined && rawWorkspace.trim().length > 0 ? rawWorkspace : undefined;
  const id = optStr(t, "id") ?? fallbackId;
  const providerId = optStr(t, "providerId");
  const updatedAt = optNum(t, "updatedAt");
  const ended =
    (t["archivedAt"] !== undefined && t["archivedAt"] !== null) ||
    (t["deletedAt"] !== undefined && t["deletedAt"] !== null);
  if (ended) {
    return {
      id,
      state: "ended",
      ...(providerId !== undefined ? { providerId } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
      ...(workspacePath !== undefined ? { workspacePath } : {}),
    };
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
  return {
    id,
    state,
    ...(providerId !== undefined ? { providerId } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(workspacePath !== undefined ? { workspacePath } : {}),
  };
}
