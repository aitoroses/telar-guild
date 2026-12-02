import { RunnerError, type Read, type RunnerSeatRef, type RunnerState } from "telar/spec";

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
export const bbThreadListChildrenArgs = (parentThread: string): readonly string[] => [
  "thread",
  "list",
  "--parent-thread",
  parentThread,
  "--include-hidden",
  "--json",
];
export const bbThreadReparentArgs = (id: string, parentThread: string): readonly string[] => [
  "thread",
  "update",
  id,
  "--parent-thread",
  parentThread,
  "--json",
];
export const bbSectionListArgs = (): readonly string[] => ["thread", "section", "list", "--json"];
export const bbSectionCreateArgs = (name: string): readonly string[] => [
  "thread",
  "section",
  "create",
  "--json",
  name,
];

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

function parseJsonObj(stdout: string, cmd: string, wrapKey: string): Rec {
  const parsed = parseJsonRoot(stdout, cmd);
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

export function parseBbThreadListIds(stdout: string): readonly string[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const rawList: readonly unknown[] | undefined = Array.isArray(parsed)
    ? parsed
    : isRec(parsed) && Array.isArray(parsed["threads"])
      ? parsed["threads"]
      : undefined;
  if (rawList === undefined) return undefined;
  const ids: string[] = [];
  for (const item of rawList) {
    if (!isRec(item)) return undefined;
    if (
      (item["archivedAt"] !== undefined && item["archivedAt"] !== null) ||
      (item["deletedAt"] !== undefined && item["deletedAt"] !== null)
    ) {
      continue;
    }
    const id = optStr(item, "id");
    if (id === undefined) return undefined;
    ids.push(id);
  }
  return ids;
}

export function parseBbSpawn(stdout: string): { readonly id: string } {
  const id = optStr(parseJsonObj(stdout, "bb thread spawn", "thread"), "id");
  if (id === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb thread spawn reply missing thread id");
  }
  return { id };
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
