import {
  RunnerError,
  formatIsoUtc,
  parseIsoUtc,
  type Read,
  type RunnerSeatRef,
  type RunnerState,
} from "telar/spec";

export const BB_DEFAULT_BIN = "bb";

export interface BbSpawnSpec {
  readonly title: string;
  readonly project?: string | undefined;
  readonly environment: string;
  readonly parentThread?: string | undefined;
  readonly section?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
}

export interface BbSection {
  readonly id: string;
  readonly name: string;
}

export interface BbShowResult {
  readonly id: string;
  readonly state: RunnerState;
  readonly providerId?: string | undefined;
  readonly updatedAt?: number | undefined;
}

export interface BbCompletedTurn {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly nativeUsd?: number | undefined;
}

export interface BbTrailingNativeUsd {
  readonly seq?: number | undefined;
  readonly deltaUsd: number;
  readonly at?: string | undefined;
  readonly turnId?: string | undefined;
}

export interface BbCompletedTurnsResult {
  readonly turns: readonly BbCompletedTurn[];
  readonly lastSeq?: number | undefined;
  readonly lastCumulativeUsd?: number | undefined;
  readonly trailingNativeUsdEvents?: readonly BbTrailingNativeUsd[] | undefined;
  readonly streamCumulativeUsd?: number | undefined;
}

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (o: Rec, k: string): string | undefined =>
  typeof o[k] === "string" && o[k].length > 0 ? o[k] : undefined;
const optNum = (o: Rec, k: string): number | undefined => {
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

export function bbSpawnArgs(spec: BbSpawnSpec): readonly string[] {
  const args = [
    "thread",
    "spawn",
    "--json",
    "--title",
    spec.title,
    "--parent-notifications",
    "off",
  ];
  const flags = [
    ["--project", spec.project],
    ["--environment", spec.environment],
    ["--parent-thread", spec.parentThread],
    ["--section", spec.section],
    ["--provider", spec.provider],
    ["--model", spec.model],
    ["--reasoning-level", spec.effort],
  ] as const;
  for (const [flag, val] of flags) if (val !== undefined) args.push(flag, val);
  if (spec.providerOptions !== undefined) {
    for (const key of Object.keys(spec.providerOptions).toSorted()) {
      const val = spec.providerOptions[key];
      if (val !== undefined) args.push("--option", `${key}=${val}`);
    }
  }
  return [...args, "--prompt-file", "-"];
}

export const bbProjectCreateArgs = (name: string, root: string): readonly string[] => [
  "project",
  "create",
  "--name",
  name,
  "--root",
  root,
  "--json",
];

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
export const bbLogArgs = (id: string, afterSeq?: number): readonly string[] =>
  afterSeq !== undefined
    ? ["thread", "log", id, "--json", "--after-seq", String(afterSeq), "--all"]
    : ["thread", "log", id, "--json", "--all"];
export const bbArchiveArgs = (id: string): readonly string[] => ["thread", "archive", id, "--json"];
export const bbStopArgs = (id: string): readonly string[] => ["thread", "stop", id, "--json"];
export const bbSectionListArgs = (): readonly string[] => ["thread", "section", "list", "--json"];
export const bbSectionCreateArgs = (name: string): readonly string[] => [
  "thread",
  "section",
  "create",
  "--json",
  name,
];

function parseJsonObj(stdout: string, cmd: string, wrapKey: string): Rec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new RunnerError("RUNNER_ERROR", `${cmd} returned invalid JSON: ${String(err)}`);
  }
  if (!isRec(parsed)) {
    throw new RunnerError("RUNNER_ERROR", `${cmd} did not return a JSON object`);
  }
  return isRec(parsed[wrapKey]) ? parsed[wrapKey] : parsed;
}

export function parseBbSectionList(stdout: string): readonly BbSection[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new RunnerError(
      "RUNNER_ERROR",
      `bb thread section list returned invalid JSON: ${String(err)}`,
    );
  }
  if (!Array.isArray(parsed)) {
    throw new RunnerError("RUNNER_ERROR", "bb thread section list did not return a JSON array");
  }
  const sections: BbSection[] = [];
  for (const item of parsed) {
    if (!isRec(item)) {
      throw new RunnerError("RUNNER_ERROR", "bb thread section list item is not a JSON object");
    }
    const id = optStr(item, "id");
    const name = optStr(item, "name");
    if (id === undefined || name === undefined) {
      throw new RunnerError("RUNNER_ERROR", "bb thread section list item missing id or name");
    }
    sections.push({ id, name });
  }
  return sections;
}

export function parseBbSectionCreate(stdout: string): { readonly id: string } {
  const id = optStr(parseJsonObj(stdout, "bb thread section create", "section"), "id");
  if (id === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb thread section create reply missing section id");
  }
  return { id };
}

export function parseBbProjectCreate(stdout: string): { readonly id: string } {
  const id = optStr(parseJsonObj(stdout, "bb project create", "project"), "id");
  if (id === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb project create reply missing project id");
  }
  return { id };
}

export function parseBbSpawn(stdout: string): { readonly id: string } {
  const id = optStr(parseJsonObj(stdout, "bb thread spawn", "thread"), "id");
  if (id === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb thread spawn reply missing thread id");
  }
  return { id };
}

export function parseBbShow(stdout: string, fallbackId: string): BbShowResult {
  const t = parseJsonObj(stdout, "bb thread show", "thread");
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
  };
}

function toIsoUtc(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return formatIsoUtc(Math.trunc(value));
  }
  if (typeof value === "string" && value.length > 0) {
    const ms = parseIsoUtc(value);
    if (ms !== undefined) return formatIsoUtc(ms);
  }
  return undefined;
}

function scopeTurnId(event: Rec): string | undefined {
  const scope = event["scope"];
  return isRec(scope) ? optStr(scope, "turnId") : undefined;
}

function contextWindowUsd(event: Rec): number | undefined {
  const data = event["data"];
  if (!isRec(data)) return undefined;
  const usage = data["contextWindowUsage"];
  if (!isRec(usage)) return undefined;
  const cost = usage["cost"];
  if (!isRec(cost) || cost["currency"] !== "USD") return undefined;
  const amount = optNum(cost, "amount");
  return amount !== undefined && amount >= 0 ? amount : undefined;
}

const roundUsd = (n: number): number => Number(n.toFixed(10));

export function parseBbCompletedTurns(
  stdout: string,
  initialCumulativeUsd = 0,
  afterSeq?: number,
): BbCompletedTurnsResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new RunnerError("RUNNER_ERROR", `bb thread log returned invalid JSON: ${String(err)}`);
  }
  const rawEvents: readonly unknown[] | undefined = Array.isArray(parsed)
    ? parsed
    : isRec(parsed) && Array.isArray(parsed["events"])
      ? parsed["events"]
      : undefined;
  if (rawEvents === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb thread log did not return a JSON event array");
  }

  const completedIds = new Set<string>();
  for (const item of rawEvents) {
    if (!isRec(item) || optStr(item, "type") !== "turn/completed") continue;
    const turnId = scopeTurnId(item);
    if (turnId !== undefined) completedIds.add(turnId);
  }
  let pendingStartMinSeq: number | undefined;
  for (const item of rawEvents) {
    if (!isRec(item) || optStr(item, "type") !== "turn/started") continue;
    const seq = optNum(item, "seq");
    const turnId = scopeTurnId(item);
    if (seq === undefined || turnId === undefined) continue;
    if (afterSeq !== undefined && seq <= afterSeq) continue;
    if (!completedIds.has(turnId)) {
      pendingStartMinSeq =
        pendingStartMinSeq === undefined ? seq : Math.min(pendingStartMinSeq, seq);
    }
  }

  const batchCompletedIds = new Set<string>();
  let lastCompletedIndex = -1;
  for (let i = 0; i < rawEvents.length; i++) {
    const item = rawEvents[i];
    if (!isRec(item) || optStr(item, "type") !== "turn/completed") continue;
    const seq = optNum(item, "seq");
    if (pendingStartMinSeq !== undefined && seq !== undefined && seq >= pendingStartMinSeq) {
      continue;
    }
    if (afterSeq !== undefined && seq !== undefined && seq <= afterSeq) continue;
    const turnId = scopeTurnId(item);
    const endedAt = toIsoUtc(item["createdAt"]);
    if (turnId !== undefined && endedAt !== undefined) {
      batchCompletedIds.add(turnId);
      lastCompletedIndex = i;
    }
  }

  const starts = new Map<string, string>();
  const pendingByTurn = new Map<string, number>();
  const turns: BbCompletedTurn[] = [];
  const trailingNativeUsdEvents: BbTrailingNativeUsd[] = [];
  const seenCompleted = new Set<string>();
  let streamUsd = initialCumulativeUsd;
  let turnConsumedUsd = initialCumulativeUsd;
  let pendingUnscoped = 0;
  let lastSeq: number | undefined;

  for (let i = 0; i < rawEvents.length; i++) {
    const item = rawEvents[i];
    if (!isRec(item)) continue;
    const seq = optNum(item, "seq");
    if (pendingStartMinSeq !== undefined && seq !== undefined && seq >= pendingStartMinSeq) {
      continue;
    }
    const type = optStr(item, "type");
    if (seq !== undefined) {
      lastSeq = lastSeq === undefined ? seq : Math.max(lastSeq, seq);
    }
    const turnId = scopeTurnId(item);
    if (type === "turn/started") {
      const at = toIsoUtc(item["createdAt"]);
      if (turnId !== undefined && at !== undefined && !starts.has(turnId)) {
        starts.set(turnId, at);
      }
    } else if (type === "thread/contextWindowUsage/updated") {
      const usd = contextWindowUsd(item);
      if (usd !== undefined && usd > streamUsd) {
        const deltaUsd = roundUsd(usd - streamUsd);
        streamUsd = usd;
        if (turnId !== undefined) {
          if (batchCompletedIds.has(turnId) && !seenCompleted.has(turnId)) {
            pendingByTurn.set(turnId, roundUsd((pendingByTurn.get(turnId) ?? 0) + deltaUsd));
          } else {
            const at = toIsoUtc(item["createdAt"]);
            trailingNativeUsdEvents.push({
              deltaUsd,
              ...(seq !== undefined ? { seq } : {}),
              ...(at !== undefined ? { at } : {}),
              turnId,
            });
          }
        } else if (i < lastCompletedIndex) {
          pendingUnscoped = roundUsd(pendingUnscoped + deltaUsd);
        } else {
          const at = toIsoUtc(item["createdAt"]);
          trailingNativeUsdEvents.push({
            deltaUsd,
            ...(seq !== undefined ? { seq } : {}),
            ...(at !== undefined ? { at } : {}),
          });
        }
      }
    } else if (type === "turn/completed") {
      if (afterSeq !== undefined && seq !== undefined && seq <= afterSeq) continue;
      const endedAt = toIsoUtc(item["createdAt"]);
      if (turnId !== undefined && endedAt !== undefined && !seenCompleted.has(turnId)) {
        seenCompleted.add(turnId);
        const turnDelta = roundUsd((pendingByTurn.get(turnId) ?? 0) + pendingUnscoped);
        pendingByTurn.delete(turnId);
        pendingUnscoped = 0;
        let nativeUsd: number | undefined;
        if (turnDelta > 0) {
          nativeUsd = turnDelta;
          turnConsumedUsd = roundUsd(turnConsumedUsd + turnDelta);
        }
        turns.push({
          id: turnId,
          startedAt: starts.get(turnId) ?? endedAt,
          endedAt,
          ...(nativeUsd !== undefined ? { nativeUsd } : {}),
        });
      }
    }
  }

  return {
    turns,
    ...(lastSeq !== undefined ? { lastSeq } : {}),
    ...(turnConsumedUsd > 0 ? { lastCumulativeUsd: turnConsumedUsd } : {}),
    ...(trailingNativeUsdEvents.length > 0 ? { trailingNativeUsdEvents } : {}),
    ...(streamUsd > 0 ? { streamCumulativeUsd: streamUsd } : {}),
  };
}
